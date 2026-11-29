import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";
import { identityHash } from "../src/schema/record.js";
import type { SessionInfo } from "@t4lly/opencode-version-adapter";

test("steer shares only delivered inputs; child result retains origin; shell, read and reasoning excluded",async t=>{
  const root=await mkdtemp(join(tmpdir(),"devledger-track-")); t.after(()=>rm(root,{recursive:true,force:true}));
  const warnings:string[]=[]; const location={directory:root,projectDirectory:root,projectID:"project"};
  const inspector={get(id:string):SessionInfo{return {id,directory:root,...(id==="child"?{parentID:"s"}:{})};}};
  const rec=new Recorder(location,inspector,code=>warnings.push(code));
  let n=0; const send=async(type:string,data:Record<string,unknown>,sessionID="s")=>{
    const e=event({type,id:`evt_${++n}`,created:Date.now(),data:{sessionID,...data}}); if(e) await rec.host(e);
  };
  const prompt=async(id:string,text:string,session="s")=>send("session.inbox.enqueued",{inboxID:id,item:{type:"user",payload:{text},delivery:"steer"}},session);
  await rec.hook({kind:"prompt",sessionID:"s",messageID:"a",prompt:{text:"原文"},delivery:"steer"});
  await prompt("a","改変後");await send("session.inbox.delivered",{inboxID:"a"});
  await send("session.execution.started",{});await send("session.step.started",{assistantMessageID:"m1",started:Date.now(),agent:"build",model:{id:"model"}});
  await prompt("b","B");
  await rec.hook({kind:"tool.completed",sessionID:"s",messageID:"m1",callID:"read",tool:"read",agent:"build",input:{path:"file.txt"},result:{content:"PRIVATE_FILE_CONTENT"}});
  await send("session.text.ended",{assistantMessageID:"m1",ordinal:0,text:"ONLY_A"});
  await send("session.shell.started",{shell:{id:"sh_1",command:"old command",cwd:root,status:"running"}});
  await send("session.inbox.delivered",{inboxID:"b"});await send("session.step.started",{assistantMessageID:"m2",started:Date.now()});
  await send("session.reasoning.ended",{assistantMessageID:"m2",text:"HIDDEN_REASONING"});
  await send("session.text.ended",{assistantMessageID:"m2",ordinal:0,text:"SHARED"});
  await send("session.created",{parentID:"s"},"child");
  await prompt("internal","internal prompt","child");
  await send("session.execution.started",{},"child");await send("session.step.started",{assistantMessageID:"cm"},"child");
  await rec.hook({kind:"tool.completed",sessionID:"s",messageID:"m1",callID:"sub",tool:"subagent",agent:"build",input:{prompt:"task"},result:{output:{sessionID:"child",status:"running"}}});
  await send("session.text.ended",{assistantMessageID:"cm",ordinal:0,text:"CHILD_OUTPUT"},"child");
  await send("session.step.ended",{assistantMessageID:"m2",finish:"stop",tokens:{input:20}});
  await send("session.execution.succeeded",{});
  await prompt("c","C");await send("session.inbox.delivered",{inboxID:"c"});await send("session.execution.started",{});
  await send("session.shell.ended",{shell:{id:"sh_1",command:"old command",exit:0,status:"exited"},output:{output:"OLD_SHELL_OUTPUT",cursor:16,size:16,truncated:false}});
  await send("session.inbox.enqueued",{inboxID:"synthetic",item:{type:"synthetic",payload:{text:"LATE_CHILD",metadata:{source:"subagent",childID:"child",state:"completed"}}}});
  await rec.close();
  const directory=join(root,".journal"), names=(await readdir(directory)).filter(n=>n.endsWith(".md"));assert.equal(names.length,3);
  async function get(message:string){const hash=identityHash({session:"s",message,created:0});return readFile(join(directory,names.find(n=>n.endsWith(`${hash}.md`))!),"utf8");}
  const a=await get("a"),b=await get("b"),c=await get("c");
  for(const x of [a,b,c]) {assert.doesNotMatch(x,/PRIVATE_FILE_CONTENT|HIDDEN_REASONING|internal prompt/);}
  assert.match(a,/原文/);assert.match(a,/改変後/);assert.match(a,/ONLY_A/);assert.doesNotMatch(b,/ONLY_A/);
  assert.match(a,/SHARED/);assert.match(b,/SHARED/);assert.equal(a.match(/SHARED/g)?.length,1);
  assert.match(a,/CHILD_OUTPUT/);assert.match(a,/LATE_CHILD/);assert.doesNotMatch(b,/CHILD_OUTPUT|LATE_CHILD/);
  assert.doesNotMatch(a,/OLD_SHELL_OUTPUT|old command/);assert.doesNotMatch(c,/OLD_SHELL_OUTPUT|LATE_CHILD/);
  assert.equal(warnings.filter(w=>w==="journal-write-failed").length,0);
});
