import assert from "node:assert/strict";
import { test } from "node:test";
import { Queue } from "../src/collector/queue.js";

test("queued observations retain callback-time values and isolate snapshot failures", async () => {
  const warnings: string[] = [], values: string[] = [];
  const queue = new Queue(code => warnings.push(code));
  const observation = { prompt: { text: "original" } };
  queue.addSnapshot(observation, async snapshot => { values.push(snapshot.prompt.text); }, "snapshot-failed");
  observation.prompt.text = "modified by another plugin";
  queue.addSnapshot({ uncloneable: () => {} }, async () => { assert.fail("invalid observation must not be processed"); }, "snapshot-failed");
  queue.addSnapshot({ text: "next" }, async snapshot => { values.push(snapshot.text); }, "snapshot-failed");
  await queue.close();
  queue.addSnapshot({ text: "after close" }, async snapshot => { values.push(snapshot.text); }, "snapshot-failed");
  assert.deepEqual(values, ["original", "next"]);
  assert.deepEqual(warnings, ["snapshot-failed"]);
});
