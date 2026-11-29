import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Journal } from "../src/storage/journal.js";
import { identityHash, recordName, type Entry } from "../src/schema/record.js";

const exec = promisify(execFile);
const r = { session: "recovery-session", message: "prompt", created: Date.UTC(2026, 10, 27) };
const entry = (text: string): Entry => ({ id: text, at:r.created, speaker:text === "prompt" ? "User" : "Assistant", texts:[`${text}\n日本語\r\n`] });
const journalURL = new URL("../src/storage/journal.js", import.meta.url).href;
const worker = `import { Journal } from ${JSON.stringify(journalURL)};
const [root, record, first, second] = process.argv.slice(1), j=new Journal(root), r=JSON.parse(record);
if (await j.write(r, JSON.parse(first), true)) await j.write(r,JSON.parse(second));`;
function writeFromProcess(root: string, id: string) {
  return exec(process.execPath, ["--input-type=module", "-e", worker, root, JSON.stringify(r), JSON.stringify(entry("prompt")), JSON.stringify(entry(id))], { timeout: 20000 });
}

test("independent OS processes claim one record without cross-process append or corruption", async t => {
  const root = await mkdtemp(join(tmpdir(), "devledger-processes-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await Promise.all([writeFromProcess(root, "WINNER_A"), writeFromProcess(root, "WINNER_B")]);
  const dir = join(root, ".journal");
  assert.deepEqual((await readdir(dir)).filter(n => n.endsWith(".md")), [recordName(r)]);
  const result = await readFile(join(dir,recordName(r)),"utf8");
  assert.equal(result.match(/WINNER_[AB]/g)?.length,1);
  assert.equal(result.match(/prompt/g)?.length,1);
  assert.equal(await new Journal(root).write(r,entry("LATE")),false);
  assert.equal(await readFile(join(dir,recordName(r)),"utf8"),result);
});

test("killed writer leaves existing bytes and a lock; compact records are never auto-truncated or resumed", {timeout:20000}, async t => {
  const root = await mkdtemp(join(tmpdir(), "devledger-crash-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const j = new Journal(root);
  await j.write(r, entry("prompt"), true);
  const dir = join(root, ".journal"), path = join(dir, recordName(r)), lock = join(dir, `${identityHash(r)}.lock`);
  const original = await readFile(path), partial = Buffer.from("## incomplete\n\n~~~text\npartial");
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
  await assert.rejects(j.write(r, entry("next")), /record lock unavailable/);
  await rmdir(lock);
  assert.equal(await new Journal(root).write(r,entry("next"),true),false);
  assert.equal(await new Journal(root).write(r,entry("next")),false);
  assert.deepEqual(await readFile(path),damaged);
});
