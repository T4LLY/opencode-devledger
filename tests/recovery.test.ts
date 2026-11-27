import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFile, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Journal } from "../src/storage/journal.js";
import { frame, inspect } from "../src/storage/markdown.js";
import { digest, identityHash, recordName, type Entry } from "../src/schema/record.js";

const exec = promisify(execFile);
const r = { session: "recovery-session", message: "prompt", created: Date.UTC(2026, 10, 27) };
const entry = (id: string): Entry => ({ id, section: id === "prompt" ? "Prompt" : "Timeline", fields: {}, texts: [`${id}\n日本語\r\n`] });
const journalURL = new URL("../src/storage/journal.js", import.meta.url).href;
const worker = `import { Journal } from ${JSON.stringify(journalURL)};
const [root, record, event, create] = process.argv.slice(1);
await new Journal(root).write(JSON.parse(record), JSON.parse(event), create === "true");`;
function writeFromProcess(root: string, id: string, create = false) {
  return exec(process.execPath, ["--input-type=module", "-e", worker, root, JSON.stringify(r), JSON.stringify(entry(id)), String(create)], { timeout: 20000 });
}

// Separate Node processes, not just two Journal objects in one process.
test("independent OS processes share one prompt and append distinct events", async t => {
  const root = await mkdtemp(join(tmpdir(), "devledger-processes-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await Promise.all([writeFromProcess(root, "prompt", true), writeFromProcess(root, "prompt", true)]);
  await Promise.all([writeFromProcess(root, "a"), writeFromProcess(root, "b"), writeFromProcess(root, "a")]);
  const dir = join(root, ".journal");
  assert.deepEqual((await readdir(dir)).filter(n => n.endsWith(".md")), [recordName(r)]);
  const result = inspect(await readFile(join(dir, recordName(r))), r);
  assert.deepEqual(result.ids, new Set(["prompt", "a", "b"].map(digest)));
  assert.equal(result.partialOffset, undefined);
});

test("killed writer leaves a lock and incomplete tail; verified recovery preserves original bytes", { timeout: 20000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "devledger-crash-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const warnings: string[] = [], j = new Journal(root, w => warnings.push(w));
  await j.write(r, entry("prompt"), true);
  const dir = join(root, ".journal"), path = join(dir, recordName(r)), lock = join(dir, `${identityHash(r)}.lock`);
  const original = await readFile(path), full = frame(entry("interrupted"));
  const partial = full.subarray(0, full.indexOf(10) + 12);
  const script = `import { mkdir, open } from "node:fs/promises";
const [lock, path, tail] = process.argv.slice(1);
await mkdir(lock); const f = await open(path, "a"); await f.writeFile(Buffer.from(tail,"base64")); await f.sync(); await f.close();
console.log("ready"); setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script, lock, path, partial.toString("base64")], { stdio: ["ignore", "pipe", "pipe"] });
  const exited = once(child, "exit");
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); });
  await new Promise<void>((resolve, reject) => {
    child.stdout.on("data", b => { if (b.toString().includes("ready")) resolve(); });
    child.once("error", reject);
    child.once("exit", () => reject(Error("writer exited before ready")));
  });
  child.kill("SIGKILL"); await exited;
  const damaged = Buffer.concat([original, partial]);
  assert.deepEqual(await readFile(path), damaged);
  await assert.rejects(j.write(r, entry("next")), /record lock unavailable/);
  assert.deepEqual(await readFile(path), damaged);
  // Manual removal is safe in this fixture because the only writer is dead.
  await rmdir(lock);
  assert.deepEqual(await j.lookup(r.session, r.message), r);
  await j.write(r, entry("next"));
  const recovered = await readFile(path);
  assert.deepEqual(recovered, Buffer.concat([original, frame(entry("next"))]));
  assert.deepEqual(await readFile(join(dir, `${identityHash(r)}-${digest(partial)}.partial`)), partial);
  assert.deepEqual(warnings, ["journal-partial-tail-recovered"]);
  assert.equal(inspect(recovered, r).partialOffset, undefined);
});

test("unknown corruption and invalid or incomplete initial frame are never truncated", async t => {
  const root = await mkdtemp(join(tmpdir(), "devledger-corrupt-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const j = new Journal(root);
  await j.write(r, entry("prompt"), true);
  const path = join(root, ".journal", recordName(r));
  const original = await readFile(path), headerEnd = original.indexOf("\n---\n\n", 4) + 6;
  const f = frame(entry("broken")), bad = Buffer.from(f);
  bad[bad.length - 1] ^= 1;
  const partialInitial = original.subarray(0, headerEnd + original.subarray(headerEnd).indexOf(10) + 2);
  for (const bytes of [partialInitial, Buffer.concat([original, bad]), Buffer.concat([original, Buffer.from("<!-- unknown")])]) {
    await writeFile(path, bytes);
    await assert.rejects(j.write(r, entry("next")));
    assert.deepEqual(await readFile(path), bytes);
  }
});

test("failed or pre-existing recovery backup never discards bytes; exact backup can be reused", async t => {
  const root = await mkdtemp(join(tmpdir(), "devledger-backup-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const j = new Journal(root);
  await j.write(r, entry("prompt"), true);
  const dir = join(root, ".journal"), path = join(dir, recordName(r));
  const original = await readFile(path), full = frame(entry("interrupted")), partial = full.subarray(0, full.indexOf(10) + 12);
  await appendFile(path, partial);
  const backup = join(dir, `${identityHash(r)}-${digest(partial)}.partial`);
  await writeFile(backup, "not the original bytes");
  await assert.rejects(j.write(r, entry("next")), /unsafe or incomplete recovery backup/);
  assert.deepEqual(await readFile(path), Buffer.concat([original, partial]));
  await writeFile(backup, partial);
  await j.write(r, entry("next"));
  assert.deepEqual(await readFile(path), Buffer.concat([original, frame(entry("next"))]));
  assert.deepEqual(await readFile(backup), partial);
});
