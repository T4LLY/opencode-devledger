import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";
import { identityHash } from "../src/schema/record.js";

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), "devledger-regression-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const warnings: string[] = [];
  const rec = new Recorder({ directory: root, projectDirectory: root, projectID: "p" }, {
    get: id => ({ id, directory: root, ...(id === "child" ? { parentID: "s" } : {}) }),
  }, w => warnings.push(w));
  let n = 0;
  async function send(type: string, data: Record<string, unknown>, sessionID = "s", durable?: { aggregateID: string; seq: number }) {
    const e = event({ id: `e-${++n}`, created: Date.now(), type, location: { directory: root }, durable, data: { sessionID, ...data } });
    assert.ok(e); await rec.host(e);
  }
  const accept = (id: string, durable?: { aggregateID: string; seq: number }) => send("session.inbox.enqueued", { inboxID: id, item: { type: "user", payload: { text: `PROMPT_${id}` } } }, "s", durable);
  const deliver = (id: string) => send("session.inbox.delivered", { inboxID: id });
  const step = (id: string, session = "s") => send("session.step.started", { assistantMessageID: id }, session);
  const text = (id: string, value: string, session = "s") => send("session.text.ended", { assistantMessageID: id, ordinal: 0, text: value }, session);
  async function get(id: string) {
    const dir = join(root, ".journal"), hash = identityHash({ session: "s", message: id, created: 0 });
    const names = (await readdir(dir)).filter(n => n.endsWith(`-${hash}.md`));
    assert.equal(names.length, 1); return readFile(join(dir, names[0]), "utf8");
  }
  async function bind() {
    await rec.hook({ kind: "tool.completed", sessionID: "s", messageID: "m", callID: "child-call", tool: "subagent", agent: "build", input: {}, result: { output: { sessionID: "child" } } });
  }
  await accept("a"); await deliver("a"); await step("m");
  return { rec, send, accept, deliver, step, text, get, bind, warnings };
}

test("late parent binding preserves child text even if session.created was not observed", async t => {
  const f = await fixture(t);
  await f.step("child-step", "child");
  await f.text("child-step", "EARLY_CHILD_TEXT", "child");
  await f.bind(); await f.rec.close();
  assert.match(await f.get("a"), /EARLY_CHILD_TEXT/);
});

test("buffered child hooks and host events replay in observation order", async t => {
  const f = await fixture(t);
  await f.send("session.created", { parentID: "s" }, "child");
  await f.step("child-step", "child");
  await f.rec.hook({ kind: "tool.before", sessionID: "child", messageID: "child-step", callID: "ask", tool: "question", agent: "build", input: {} });
  await f.send("form.created", { form: { id: "form", title: "EARLY_QUESTION", metadata: { kind: "question", tool: { messageID: "child-step", id: "ask" } } } }, "child");
  await f.send("form.replied", { id: "form", answer: "EARLY_ANSWER" }, "child");
  await f.bind(); await f.rec.close();
  const md = await f.get("a"); assert.match(md, /EARLY_QUESTION/); assert.match(md, /EARLY_ANSWER/);
});

test("moved session cannot create new records or attach synthetic notifications", async t => {
  const f = await fixture(t);
  await f.bind();
  await f.send("session.moved", {});
  await f.accept("b");
  await f.send("session.inbox.enqueued", { inboxID: "notice", item: { type: "synthetic", payload: { text: "STALE_NOTIFICATION", metadata: { source: "subagent", childID: "child" } } } });
  await f.rec.close();
  await assert.rejects(f.get("b"));
  assert.doesNotMatch(await f.get("a"), /STALE_NOTIFICATION/);
});

test("late accepted user input is preserved without retroactive step ownership", async t => {
  const f = await fixture(t);
  await f.send("session.step.started", { assistantMessageID: "current" }, "s", { aggregateID: "s", seq: 10 });
  await f.accept("b", { aggregateID: "s", seq: 9 });
  await f.text("current", "ONLY_A");
  await f.send("session.inbox.delivered", { inboxID: "b" }, "s", { aggregateID: "s", seq: 9 });
  await f.send("session.step.started", { assistantMessageID: "next" }, "s", { aggregateID: "s", seq: 11 });
  await f.text("next", "STILL_ONLY_A");
  const b = await f.get("b"); assert.match(b, /PROMPT_b/); assert.doesNotMatch(b, /ONLY_A/);
  await f.send("session.inbox.delivered", { inboxID: "b" }, "s", { aggregateID: "s", seq: 12 });
  await f.step("shared"); await f.text("shared", "SHARED_AFTER_VALID_DELIVERY");
  await f.rec.close();
  assert.match(await f.get("a"), /STILL_ONLY_A/);
  assert.match(await f.get("b"), /SHARED_AFTER_VALID_DELIVERY/);
});

test("sequence numbers from independent durable aggregates do not suppress session state", async t => {
  const f = await fixture(t);
  await f.send("form.replied", { id: "unknown" }, "s", { aggregateID: "form", seq: 100 });
  await f.accept("b", { aggregateID: "s", seq: 1 });
  await f.send("session.inbox.delivered", { inboxID: "b" }, "s", { aggregateID: "s", seq: 2 });
  await f.send("session.step.started", { assistantMessageID: "shared" }, "s", { aggregateID: "s", seq: 3 });
  await f.text("shared", "SHARED"); await f.rec.close();
  assert.match(await f.get("b"), /SHARED/);
});

test("step failure persists its observed partial text before execution ends", async t => {
  const f = await fixture(t);
  await f.send("session.text.delta", { assistantMessageID: "m", ordinal: 0, delta: "FAILED_PARTIAL" });
  await f.send("session.step.failed", { assistantMessageID: "m" });
  assert.match(await f.get("a"), /Assistant \(incomplete\)[\s\S]*FAILED_PARTIAL/);
  await f.rec.close(); assert.equal((await f.get("a")).match(/FAILED_PARTIAL/g)?.length, 1);
});
