import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";
import { identityHash } from "../src/schema/record.js";

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), "devledger-background-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const warnings: string[] = [];
  const rec = new Recorder({ directory: root, projectDirectory: root, projectID: "p" }, {
    get: id => ({ id, directory: root, ...(id === "child" ? { parentID: "s" } : {}) }),
  }, w => warnings.push(w));
  let n = 0;
  async function send(type: string, data: Record<string, unknown>, sessionID = "s") {
    const e = event({ id: `event-${++n}`, created: Date.now(), type, location: { directory: root }, data: { sessionID, ...data } });
    assert.ok(e); await rec.host(e);
  }
  async function accept(id: string) {
    await send("session.inbox.enqueued", { inboxID: id, item: { type: "user", payload: { text: `prompt ${id}` } } });
  }
  async function deliver(id: string) { await send("session.inbox.delivered", { inboxID: id }); }
  async function step(id: string) { await send("session.step.started", { assistantMessageID: id, started: Date.now() }); }
  async function bind(id: string) {
    await rec.hook({ kind: "tool.completed", sessionID: "s", messageID: id, callID: `call-${id}`, tool: "subagent", agent: "build", input: {}, result: { output: { sessionID: "child" } } });
  }
  async function notify(id: string, childID = "child") {
    await send("session.inbox.enqueued", { inboxID: id, item: { type: "synthetic", payload: { text: `notice ${id}`, metadata: { source: "subagent", childID, state: "completed" } } } });
  }
  async function text(id: string, value: string) { await send("session.text.ended", { assistantMessageID: id, ordinal: 0, text: value }); }
  async function finish(id: string) {
    await send("session.step.ended", { assistantMessageID: id, finish: "stop" });
    await send("session.execution.succeeded", {});
  }
  async function records() {
    const dir = join(root, ".journal"), names = (await readdir(dir)).filter(x => x.endsWith(".md"));
    const get = async (id: string) => {
      const file = names.find(x => x.endsWith(`${identityHash({ session: "s", message: id, created: 0 })}.md`));
      assert.ok(file); return readFile(join(dir, file), "utf8");
    };
    return { names, get };
  }
  await accept("a"); await deliver("a"); await step("m-a"); await bind("m-a"); await finish("m-a");
  return { rec, send, accept, deliver, step, bind, notify, text, finish, records, warnings };
}

test("background delivery resumes original record without creating a synthetic prompt record", async t => {
  const f = await fixture(t);
  await f.notify("notice-1");
  await f.deliver("notice-1"); await f.step("background-step");
  await f.text("background-step", "BACKGROUND_REPLY"); await f.finish("background-step");
  await f.rec.close();
  const r = await f.records(); assert.equal(r.names.length, 1);
  const a = await r.get("a"); assert.match(a, /notice notice-1/); assert.equal(a.match(/BACKGROUND_REPLY/g)?.length,1);
  assert.doesNotMatch(a, /"message":"notice-1"/);
});

test("queued background notification joins only after delivery; new input does not steal origin", async t => {
  const f = await fixture(t);
  await f.notify("notice-2"); await f.accept("b"); await f.deliver("b"); await f.step("m-b");
  await f.text("m-b", "B_BEFORE_DELIVERY");
  await f.deliver("notice-2"); await f.step("shared-step"); await f.text("shared-step", "SHARED_AFTER_DELIVERY"); await f.finish("shared-step");
  await f.rec.close(); const r = await f.records(); assert.equal(r.names.length, 2);
  const a = await r.get("a"), b = await r.get("b");
  assert.doesNotMatch(a, /B_BEFORE_DELIVERY/); assert.match(b, /B_BEFORE_DELIVERY/);
  for (const value of [a, b]) { assert.match(value, /SHARED_AFTER_DELIVERY/); assert.equal(value.match(/SHARED_AFTER_DELIVERY/g)?.length,1); }
});

test("cancelled, unresolved and reused-child notifications never become user inputs or add stale owners", async t => {
  const f = await fixture(t);
  await f.notify("cancelled"); await f.send("session.inbox.cancelled", { inboxID: "cancelled" });
  await f.notify("unknown", "unknown-child"); await f.deliver("unknown");
  await f.notify("stale");
  await f.accept("b"); await f.deliver("b"); await f.step("m-b"); await f.bind("m-b");
  await f.deliver("stale"); await f.step("after-reuse"); await f.text("after-reuse", "B_ONLY_AFTER_REUSE"); await f.finish("after-reuse");
  await f.rec.close(); const r = await f.records(); assert.equal(r.names.length, 2);
  const a = await r.get("a"), b = await r.get("b");
  assert.match(a, /notice cancelled/); assert.doesNotMatch(a, /B_ONLY_AFTER_REUSE/); assert.match(b, /B_ONLY_AFTER_REUSE/);
  assert.ok(f.warnings.includes("subagent-notification-origin-unavailable")); assert.ok(f.warnings.includes("subagent-origin-ambiguous"));
});
