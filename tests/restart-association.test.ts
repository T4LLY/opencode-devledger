import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";
import { identityHash } from "../src/schema/record.js";

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), "devledger-resume-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const warnings: string[] = [];
  const recorder = () => new Recorder({ directory: root, projectDirectory: root, projectID: "p" }, { get: id => ({ id, directory: root }) }, w => warnings.push(w));
  let n = 0;
  function make(type: string, data: Record<string, unknown>) {
    const seq = ++n;
    const e = event({ type, id: `resume-${seq}`, created: Date.now(), location: { directory: root }, durable: { aggregateID: "s", seq, version: 1 }, data: { sessionID: "s", ...data } });
    assert.ok(e); return e;
  }
  function accepted(id: string) { return make("session.inbox.enqueued", { inboxID: id, item: { type: "user", payload: { text: `prompt-${id}` } } }); }
  function delivery(id: string) { return make("session.inbox.delivered", { inboxID: id }); }
  async function answer(rec: Recorder, id: string, text: string) {
    await rec.host(make("session.execution.started", {}));
    await rec.host(make("session.step.started", { assistantMessageID: id }));
    await rec.host(make("session.text.ended", { assistantMessageID: id, ordinal: 0, text }));
    await rec.host(make("session.step.ended", { assistantMessageID: id, finish: "stop" }));
    await rec.host(make("session.execution.succeeded", {}));
  }
  async function path(message: string) {
    const dir = join(root, ".journal"), hash = identityHash({ session: "s", message, created: 0 });
    const names = (await readdir(dir)).filter(n => n.endsWith(`-${hash}.md`));
    assert.equal(names.length, 1); return join(dir, names[0]);
  }
  const content = async (message: string) => readFile(await path(message), "utf8");
  return { warnings, recorder, make, accepted, delivery, answer, path, content };
}

test("restart with explicit new delivery resumes the existing record; historical replay cannot activate it", async t => {
  const f = await fixture(t);
  const original = f.recorder(), a = f.accepted("a"), delivered = f.delivery("a");
  await original.host(a); await original.host(delivered); await f.answer(original, "m1", "BEFORE_RESTART"); await original.close();
  const before = await f.content("a");
  const restarted = f.recorder();
  // Replay acceptance and delivery before any new sequence is observed. The
  // in-memory seen set is empty, but the durable event IDs already exist.
  await restarted.host(a); await restarted.host(delivered);
  await restarted.host(f.accepted("b")); await restarted.host(f.delivery("b"));
  await f.answer(restarted, "m2", "ONLY_B");
  assert.equal(await f.content("a"), before);
  assert.match(await f.content("b"), /ONLY_B/);
  assert.ok(f.warnings.includes("delivery-not-new-or-unpersisted"));
  await restarted.close();
  const again = f.recorder();
  // A fresh delivery carries the same user message ID but a new host event ID.
  // No new prompt or acceptance is needed to find the existing Markdown.
  await again.host(f.delivery("a")); await f.answer(again, "m3", "RESUMED_A"); await again.close();
  const after = await f.content("a");
  assert.ok(after.startsWith(before)); assert.match(after, /RESUMED_A/); assert.match(after, /existing journal resumed; downtime events not replayed/);
  assert.doesNotMatch(await f.content("b"), /RESUMED_A/);
});

test("restart without a new delivery never infers owners; corrupt records remain unchanged", async t => {
  const f = await fixture(t), original = f.recorder();
  await original.host(f.accepted("a")); await original.host(f.delivery("a")); await original.close();
  const initial = await f.content("a");
  const restarted = f.recorder();
  await f.answer(restarted, "unlinked", "NO_DELIVERY");
  assert.equal(await f.content("a"), initial);
  await appendFile(await f.path("a"), "unknown corrupt tail");
  const corrupt = await f.content("a");
  await restarted.host(f.delivery("a")); await f.answer(restarted, "invalid", "NO_CORRUPT_RESUME"); await restarted.close();
  assert.equal(await f.content("a"), corrupt);
  assert.ok(f.warnings.includes("record-resume-unavailable"));
});
