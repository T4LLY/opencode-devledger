import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";
import { observeHostDiff } from "../src/storage/host-diff.js";

test("catalog identity classifies a Call consistently while unknown tools stay generic", async t => {
  const root = await mkdtemp(join(tmpdir(),"devledger-mcp-")); t.after(()=>rm(root,{recursive:true,force:true}));
  const r = new Recorder({directory:root,projectDirectory:root,projectID:"p"},{get:id=>({id,directory:root})},()=>{}, {mcpTools:async()=>[{id:"mcp.exact",namespace:"server"}]});
  let n=0;
  async function send(type:string,data:Record<string,unknown>) {
    const e=event({type,id:`mcp-${++n}`,created:Date.now(),location:{directory:root},data:{sessionID:"s",...data}});
    assert.ok(e); await r.host(e);
  }
  await send("session.inbox.enqueued",{inboxID:"p",item:{type:"user",payload:{text:"test"}}});
  await send("session.inbox.delivered",{inboxID:"p"});
  await send("session.step.started",{assistantMessageID:"m"});
  for (const [id,tool] of [["a","mcp.exact"],["b","mcp.lookalike"]]) {
    await r.hook({kind:"tool.before",sessionID:"s",messageID:"m",callID:id,tool,agent:"build",input:{probe:1}});
    await send("session.tool.input.started",{assistantMessageID:"m",id,name:tool});
    await send("session.tool.success",{assistantMessageID:"m",id,content:`result-${id}`,executed:true});
  }
  await r.close();
  const dir=join(root,".journal"), file=(await readdir(dir)).find(x=>x.endsWith(".md"))!;
  const md=await readFile(join(dir,file),"utf8");
  assert.equal((md.match(/## MCP\n/g)??[]).length,3);
  assert.equal((md.match(/## Tool\n/g)??[]).length,3);
  assert.match(md,/MCP namespace: "server"/); assert.match(md,/result-a/); assert.match(md,/result-b/);
  assert.match(md,/downtime not replayed/);
});

test("host working diff retains only matching root Step files and falls back on unavailable Git scope", async ()=>{
  const root=join(tmpdir(),"host-diff-root"), location={directory:root,projectDirectory:root,projectID:"p"};
  let calls=0;
  const reader={working:async()=>{ calls++; return [
    {file:"a.txt",status:"modified",patch:"+new\n",additions:1,deletions:0},
    {file:"b.txt",status:"modified",patch:"OTHER"},
    {file:"../outside.txt",status:"modified",patch:"OUTSIDE"},
    {file:".journal/record.md",status:"modified",patch:"JOURNAL"},
    {file:"renamed.txt",status:"renamed",patch:"RENAME"},
  ]; }};
  const git={"Git root matches project":true,"Git diff status":"observed scoped Git patch and numstat"};
  const result=await observeHostDiff(reader,location,["a.txt","../outside.txt",".journal/record.md","renamed.txt"],git);
  assert.deepEqual(result.texts,["+new\n"]);
  assert.match(String(result.fields["File observation basis"]),/not Session Snapshot/);
  assert.equal((result.fields["Host VCS files"] as unknown[]).length,2);
  assert.deepEqual((await observeHostDiff(reader,location,["a.txt"],{"Git diff status":"partial Git observation"})).texts,[]);
  assert.deepEqual((await observeHostDiff(reader,{...location,directory:join(root,"nested")},["a.txt"],git)).texts,[]);
  assert.deepEqual((await observeHostDiff(reader,location,["a.txt"],{...git,"Git root matches project":false})).texts,[]);
  assert.equal(calls,1);
  assert.equal((await observeHostDiff({working:async()=>{throw Error("unavailable");}},location,["a.txt"],git)).fields["Host VCS status"],"unavailable");
});
