import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";
import { identityHash } from "../src/schema/record.js";

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root=await mkdtemp(join(tmpdir(),"devledger-conversation-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const rec=new Recorder({directory:root,projectDirectory:root,projectID:"p"},{get:id=>({id,directory:root,...(id==="child"?{parentID:"s"}:{})})},()=>{});
  let n=0;
  async function send(type:string,data:Record<string,unknown>,sessionID="s") {
    const e=event({id:`conv-${++n}`,type,created:Date.now(),location:{directory:root},data:{sessionID,...data}});
    if(e) await rec.host(e);
  }
  const accept=async(id:string)=>send("session.inbox.enqueued",{inboxID:id,item:{type:"user",payload:{text:`PROMPT_${id}`}}});
  const deliver=async(id:string)=>send("session.inbox.delivered",{inboxID:id});
  const step=async(id:string,session="s")=>send("session.step.started",{assistantMessageID:id,agent:"build",model:{id:"test-model",providerID:"test-provider"}},session);
  const text=async(id:string,value:string,session="s")=>send("session.text.ended",{assistantMessageID:id,ordinal:0,text:value},session);
  const end=async(id:string,finish="stop",session="s")=>send("session.step.ended",{assistantMessageID:id,finish,tokens:{input:12,output:3},cost:0.01,files:["NO_FILE_LIST"],snapshot:"NO_SNAPSHOT"},session);
  async function get(id:string) {
    const dir=join(root,".journal"), hash=identityHash({session:"s",message:id,created:0});
    const names=(await readdir(dir)).filter(n=>n.endsWith(`-${hash}.md`));assert.equal(names.length,1);
    return readFile(join(dir,names[0]),"utf8");
  }
  await accept("a");await deliver("a");await step("m");
  return {rec,send,accept,deliver,step,text,end,get};
}

test("large generic tool output, shell, diffs, permissions and reasoning never enter the conversation journal",async t=>{
  const f=await fixture(t), bulk="NO_TOOL_BODY".repeat(100_000);
  for(const tool of ["read","shell","edit","execute","unityMCP_manage_material","websearch","skill"]) {
    const identity={sessionID:"s",messageID:"m",callID:tool,agent:"build",tool,input:{command:"NO_COMMAND",payload:bulk}};
    await f.rec.hook({kind:"tool.before",...identity});
    await f.rec.hook({kind:"tool.completed",...identity,result:{content:bulk,metadata:{patch:bulk}}});
    await f.send("session.tool.input.started",{assistantMessageID:"m",id:tool,name:tool});
    await f.send("session.tool.called",{assistantMessageID:"m",id:tool,input:identity.input});
    await f.send("session.tool.progress",{assistantMessageID:"m",id:tool,content:bulk});
    await f.send("session.tool.success",{assistantMessageID:"m",id:tool,content:bulk});
  }
  await f.send("session.shell.ended",{shell:{command:"NO_COMMAND",exit:7},output:{output:bulk}});
  await f.send("permission.asked",{message:"NO_PERMISSION"});
  await f.send("session.compaction.ended",{text:"NO_COMPACTION"});
  await f.send("session.reasoning.ended",{assistantMessageID:"m",text:"NO_REASONING"});
  await f.text("m","KEEP_PUBLIC");await f.end("m","tool-calls");await f.step("final");await f.text("final","KEEP_FINAL");await f.end("final");
  await f.send("session.execution.succeeded",{});await f.rec.close();
  const md=await f.get("a");
  assert.match(md,/PROMPT_a/);assert.match(md,/KEEP_PUBLIC/);assert.equal(md.match(/KEEP_FINAL/g)?.length,1);
  assert.doesNotMatch(md,/test-model|test-provider|"input":12|# Statistics|# Result|Event ID|devledger:frame|schema:|Bytes:/);
  assert.doesNotMatch(md,/NO_TOOL_BODY|NO_COMMAND|NO_PERMISSION|NO_COMPACTION|NO_REASONING|NO_FILE_LIST|NO_SNAPSHOT|## (Tool|Shell|MCP|Git|File Modified)/);
  assert.ok(Buffer.byteLength(md)<500,"large excluded events must not grow the journal");
});

test("Subagent request and response are retained once across hook and host, distinct variants remain, and background acknowledgements are excluded",async t=>{
  const f=await fixture(t);
  const identity={sessionID:"s",messageID:"m",callID:"call",tool:"subagent",agent:"build",input:{prompt:"DELEGATED_TEXT",agent:"explore",ignored:"NO_SUBAGENT_INPUT_METADATA"}};
  await f.send("session.tool.input.started",{assistantMessageID:"m",id:"call",name:"subagent"});
  await f.send("session.tool.called",{assistantMessageID:"m",id:"call",input:identity.input});
  await f.rec.hook({kind:"tool.before",...identity});
  await f.rec.hook({kind:"tool.completed",...identity,result:{content:"SYNC_REPLY",metadata:{sessionID:"child",status:"completed",ignored:"NO_SUBAGENT_RESULT_METADATA"}}});
  await f.send("session.tool.success",{assistantMessageID:"m",id:"call",metadata:{sessionID:"child",status:"completed"},content:[{type:"text",text:"SYNC_REPLY"}]});
  await f.send("session.tool.success",{assistantMessageID:"m",id:"call",metadata:{sessionID:"child",status:"completed"},content:"DISTINCT_REPLY"});
  await f.send("session.step.started",{assistantMessageID:"child-step"},"child");
  await f.text("child-step","CHILD_PUBLIC_TEXT","child");await f.end("child-step","stop","child");
  await f.send("session.execution.succeeded",{},"child");
  const bg={...identity,callID:"background",input:{prompt:"BACKGROUND_REQUEST"}};
  await f.rec.hook({kind:"tool.before",...bg});
  await f.rec.hook({kind:"tool.completed",...bg,result:{content:"NO_RUNNING_ACK",metadata:{sessionID:"child",status:"running"}}});
  await f.send("session.tool.success",{assistantMessageID:"m",id:"background",content:"NO_RUNNING_ACK"});
  await f.send("session.inbox.enqueued",{inboxID:"notice",item:{type:"synthetic",payload:{text:"BACKGROUND_NOTIFICATION",metadata:{source:"subagent",childID:"child",state:"completed"}}}});
  await f.send("session.inbox.delivered",{inboxID:"notice"});
  await f.rec.close();const md=await f.get("a");
  assert.equal(md.match(/DELEGATED_TEXT/g)?.length,1);assert.equal(md.match(/SYNC_REPLY/g)?.length,1);
  for(const word of ["DISTINCT_REPLY","CHILD_PUBLIC_TEXT","BACKGROUND_REQUEST","BACKGROUND_NOTIFICATION"]) assert.match(md,new RegExp(word));
  assert.match(md,/Assistant → explore/);assert.match(md,/explore → Assistant/);
  assert.doesNotMatch(md,/NO_RUNNING_ACK|NO_SUBAGENT_INPUT_METADATA|NO_SUBAGENT_RESULT_METADATA|# Result/);
});

test("public answer is saved once before later input and does not wait for execution success",async t=>{
  const f=await fixture(t);
  await f.text("m","A_FINAL");await f.accept("b");await f.end("m");
  const a=await f.get("a"), b=await f.get("b");
  assert.equal(a.match(/A_FINAL/g)?.length,1);assert.doesNotMatch(b,/A_FINAL/);
  await f.deliver("b");await f.step("b-step");await f.text("b-step","B_FINAL");await f.end("b-step");await f.send("session.execution.succeeded",{});
  await f.rec.close();assert.equal((await f.get("b")).match(/B_FINAL/g)?.length,1);
});

test("only linked question forms and their answers are retained",async t=>{
  const f=await fixture(t);
  await f.rec.hook({kind:"tool.before",sessionID:"s",messageID:"m",callID:"ask",tool:"question",agent:"build",input:{}});
  await f.send("form.created",{form:{id:"q",title:"KEEP_QUESTION",fields:[{label:"Choose"}],metadata:{kind:"question",tool:{messageID:"m",id:"ask"}}}});
  await f.send("form.replied",{id:"q",answer:{choice:"KEEP_ANSWER"}});
  await f.send("form.created",{form:{id:"credentials",title:"NO_CREDENTIAL_FORM",metadata:{kind:"credentials",tool:{messageID:"m",id:"ask"}}}});
  await f.send("form.replied",{id:"credentials",answer:"NO_CREDENTIAL_ANSWER"});
  await f.rec.close();const md=await f.get("a");assert.match(md,/KEEP_QUESTION/);assert.match(md,/KEEP_ANSWER/);assert.doesNotMatch(md,/NO_CREDENTIAL_/);
});
