import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";
import { Scope } from "../src/tracking/scope.js";
import type { SessionInfo } from "@t4lly/opencode-version-adapter";

// Shapes from the 2.4.2 live probe; all IDs and text below are synthetic.
// The probe does not contain an accepted prompt, so the initial delivery is a fixture.
test("global bus location filter, unexecuted call error, usage and terminal order", async t => {
  const root = await mkdtemp(join(tmpdir(), "devledger-live-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const a = join(root, "a"), b = join(root, "b");
  await Promise.all([mkdir(a),mkdir(b)]);
  let directory = a;
  const inspector = { get(id: string): SessionInfo { return { id, directory }; } };
  const warnings: string[] = [];
  const first = new Recorder({directory:a,projectDirectory:a,projectID:"a"},inspector,w=>warnings.push(w));
  const other = new Recorder({directory:b,projectDirectory:b,projectID:"b"},inspector,w=>warnings.push(w));
  let n=0;
  const send = async (type: string, data: Record<string,unknown>, loc: string | null = a) => {
    const seq=++n;
    const e=event({id:`event-${seq}`,created:Date.now(),type,
      ...(loc===null?{}:{location:{directory:loc},durable:{aggregateID:"s",seq,version:1}}), data:{sessionID:"s",...data}});
    assert.ok(e);
    await first.host(e); await other.host(e);
  };
  await send("session.inbox.enqueued",{inboxID:"p",item:{type:"user",payload:{text:"fixture"},delivery:"steer"}});
  await send("session.inbox.delivered",{inboxID:"p"});
  await send("session.execution.started",{});
  await send("session.step.started",{assistantMessageID:"m1",agent:"build",model:{id:"model",providerID:"provider"},started:Date.now()});
  await send("session.tool.failed",{assistantMessageID:"m1",id:"failed-call",executed:false,error:{type:"error",message:"NOT_EXECUTED"}});
  await send("session.tool.failed",{assistantMessageID:"foreign",id:"foreign-call",executed:false,error:{message:"UNKNOWN_ORIGIN"}});
  await send("session.step.started",{assistantMessageID:"m2",started:Date.now()});
  await send("session.text.ended",{assistantMessageID:"m2",ordinal:0,text:"FINAL_TEXT"});
  await first.hook({kind:"idle",sessionID:"s",background:[]});
  await send("session.step.ended",{assistantMessageID:"m2",finish:"stop",cost:0.01,tokens:{input:20,output:7},files:[]});
  await send("session.usage.updated",{cost:0.03,tokens:{input:40,output:10,cache:{read:3,write:0}}},null);
  await send("session.execution.succeeded",{});
  await first.close(); await other.close();
  assert.deepEqual(await readdir(b),[]);
  const dir=join(a,".journal"), [file]=(await readdir(dir)).filter(x=>x.endsWith(".md"));
  const text=await readFile(join(dir,file),"utf8");
  assert.match(text,/NOT_EXECUTED/); assert.match(text,/"failure before execution"/);
  assert.doesNotMatch(text,/UNKNOWN_ORIGIN/);
  assert.match(text,/session total \(not additive\)/); assert.match(text,/"input":40/);
  assert.match(text,/# Result[\s\S]*FINAL_TEXT/);
  assert.equal(warnings.filter(x=>x.includes("write-failed")).length,0);
});

test("workspace omitted in envelope is verified via inspector; explicit mismatch is rejected", async t => {
  const root=await mkdtemp(join(tmpdir(),"devledger-workspace-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let workspaceId="w";
  const scope=new Scope({directory:root,projectDirectory:root,projectID:"p",workspaceID:"w"},{get:id=>({id,directory:root,workspaceId})});
  assert.equal(await scope.event("s",{directory:root}),true);
  workspaceId="other";
  assert.equal(await scope.event("s",{directory:root}),false);
  assert.equal(await scope.event("s",{directory:root,workspaceID:"other"}),false);
});

test("normal cleanup preserves observed partial text without manufacturing a result", async t => {
  const root=await mkdtemp(join(tmpdir(),"devledger-partial-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const rec=new Recorder({directory:root,projectDirectory:root,projectID:"p"},{get:id=>({id,directory:root})},()=>{});
  let n=0;
  async function send(type:string,data:Record<string,unknown>){
    const e=event({id:`e${++n}`,created:Date.now(),type,location:{directory:root},data:{sessionID:"s",...data}});
    assert.ok(e);await rec.host(e);
  }
  await send("session.inbox.enqueued",{inboxID:"p",item:{type:"user",payload:{text:"prompt"}}});
  await send("session.inbox.delivered",{inboxID:"p"});
  await send("session.step.started",{assistantMessageID:"m",started:Date.now()});
  await send("session.text.delta",{assistantMessageID:"m",ordinal:0,delta:"partial "});
  await send("session.text.delta",{assistantMessageID:"m",ordinal:0,delta:"text"});
  await rec.close();
  const dir=join(root,".journal"), [file]=(await readdir(dir)).filter(x=>x.endsWith(".md"));
  const text=await readFile(join(dir,file),"utf8");
  assert.match(text,/partial text/);assert.match(text,/execution outcome not observed/);assert.doesNotMatch(text,/# Result|Execution status/);
});

test("a reused child with conflicting owners does not attach new child text to either prompt", async t => {
  const root=await mkdtemp(join(tmpdir(),"devledger-child-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const warnings:string[]=[];
  const rec=new Recorder({directory:root,projectDirectory:root,projectID:"p"},{get:id=>({id,directory:root,...(id==="child"?{parentID:"s"}:{})})},w=>warnings.push(w));
  let n=0;
  async function send(type:string,data:Record<string,unknown>,sessionID="s"){
    const e=event({id:`c${++n}`,created:Date.now(),type,location:{directory:root},data:{sessionID,...data}});
    assert.ok(e);await rec.host(e);
  }
  async function start(id:string){
    await send("session.inbox.enqueued",{inboxID:id,item:{type:"user",payload:{text:id}}});
    await send("session.inbox.delivered",{inboxID:id});
    await send("session.step.started",{assistantMessageID:`m-${id}`,started:Date.now()});
    await rec.hook({kind:"tool.completed",sessionID:"s",messageID:`m-${id}`,callID:`call-${id}`,tool:"subagent",agent:"build",input:{},result:{output:{sessionID:"child"}}});
  }
  await start("a");
  await send("session.step.started",{assistantMessageID:"child-a",started:Date.now()},"child");
  await send("session.text.ended",{assistantMessageID:"child-a",ordinal:0,text:"FIRST_CHILD"},"child");
  await send("session.execution.succeeded",{},"child");
  await send("session.execution.succeeded",{});
  await start("b");
  await send("session.step.started",{assistantMessageID:"child-b",started:Date.now()},"child");
  await send("session.text.ended",{assistantMessageID:"child-b",ordinal:0,text:"AMBIGUOUS_CHILD"},"child");
  await rec.close();
  const dir=join(root,".journal"), names=(await readdir(dir)).filter(x=>x.endsWith(".md"));
  const contents=await Promise.all(names.map(x=>readFile(join(dir,x),"utf8")));
  assert.equal(contents.length,2); assert.equal(contents.filter(x=>x.includes("FIRST_CHILD")).length,1);
  assert.ok(contents.every(x=>!x.includes("AMBIGUOUS_CHILD")));assert.ok(warnings.includes("subagent-origin-ambiguous"));
});
