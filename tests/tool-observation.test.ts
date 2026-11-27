import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";
import { toolCategory, toolClassification } from "../src/normalizer/events.js";

test("search classification uses exact names and unknown tools retain unverified origin", () => {
  for (const name of ["websearch", "opencode.tool.grep"]) {
    assert.equal(toolCategory(name), "Search");
    assert.match(String(toolClassification(name)["Tool classification basis"]), /exact known-name match; origin not verified/);
  }
  for (const name of ["mcp_example_search", "my_websearch", "custom_tool"]) {
    assert.equal(toolCategory(name), "Tool");
    assert.match(String(toolClassification(name)["Tool classification basis"]), /origin unavailable/);
  }
});

test("tool progress and input start are attributed without inventing execution or leaking excluded bodies", async t => {
  const root = await mkdtemp(join(tmpdir(), "devledger-tools-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const recorder = new Recorder({ directory:root, projectDirectory:root, projectID:"p" }, { get:id=>({id,directory:root}) }, ()=>{});
  let seq=0;
  async function send(type:string,data:Record<string,unknown>) {
    const e=event({type,id:`tool-${++seq}`,created:Date.now(),location:{directory:root},data:{sessionID:"s",...data}});
    assert.ok(e); await recorder.host(e);
  }
  await send("session.inbox.enqueued",{inboxID:"p",item:{type:"user",payload:{text:"fixture"}}});
  await send("session.inbox.delivered",{inboxID:"p"});
  await send("session.step.started",{assistantMessageID:"m"});
  for (const [id,name] of [["q","websearch"],["r","read"],["x","execute"],["u","mcp_example_search"]]) {
    await send("session.tool.input.started",{assistantMessageID:"m",id,name});
    const marker=id==="r"||id==="x"?"EXCLUDED_BODY":"PUBLIC_PROGRESS_"+id;
    await send("session.tool.progress",{assistantMessageID:"m",id,metadata:{status:marker,headers:{authorization:"EXCLUDED_HEADER"}},content:marker});
    await send("session.tool.success",{assistantMessageID:"m",id});
  }
  await send("session.tool.progress",{assistantMessageID:"m",id:"missing",content:"UNLINKED"});
  await recorder.hook({kind:"tool.completed",sessionID:"s",messageID:"m",callID:"hook",tool:"webfetch",agent:"build",input:{url:"https://example.invalid"},result:{content:"HOOK_SEARCH_RESULT"}});
  await recorder.close();
  const dir=join(root,".journal"), [file]=(await readdir(dir)).filter(n=>n.endsWith(".md"));
  const text=await readFile(join(dir,file),"utf8");
  assert.match(text,/input started; execution not established/);
  assert.match(text,/## Search[\s\S]*PUBLIC_PROGRESS_q/);
  assert.match(text,/Progress metadata: \{"status":"PUBLIC_PROGRESS_q"\}/);
  assert.match(text,/Status: "progress"/);
  assert.match(text,/Completeness: "host content unavailable"/);
  assert.match(text,/Tool: "mcp_example_search"[\s\S]*unclassified tool name; origin unavailable/);
  assert.match(text,/HOOK_SEARCH_RESULT/);
  assert.doesNotMatch(text,/EXCLUDED_BODY|EXCLUDED_HEADER|UNLINKED|## MCP|~~~text\n\{\}\n~~~/);
});
