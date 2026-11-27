import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verification } from "../src/normalizer/verification.js";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";

test("verification classification only recognizes direct commands, not arbitrary shell syntax", () => {
  for (const [command, kind] of [["cargo test --workspace", "test"], ["npm.cmd run ci", "script:ci"], ["openspec validate --all --strict", "spec validation"], ["node --test test.js", "test"], ["python -m pytest", "test"], ["dotnet build", "build"]]) {
    assert.equal(verification(command)["Verification kind"], kind);
  }
  for (const command of ["echo cargo test", "cargo test; exit 0", "cargo test | tee log", "cargo test\nexit 0", "cargo test $(echo a)", "pwsh -Command cargo test", "npm run unknown", "cargo test && echo ok", "cargo test # comment", undefined]) assert.deepEqual(verification(command), {});
});

test("verification output and file observations remain evidence, not inferred success or authorship", async t => {
  const root = await mkdtemp(join(tmpdir(), "devledger-verification-"));
  t.after(() => rm(root, {recursive:true,force:true}));
  const rec = new Recorder({directory:root,projectDirectory:root,projectID:"p"},{get:id=>({id,directory:root})},()=>{});
  let n=0;
  async function send(type:string,data:Record<string,unknown>) {
    const e=event({type,id:`e${++n}`,created:Date.now(),location:{directory:root},data:{sessionID:"s",...data}});
    assert.ok(e); await rec.host(e);
  }
  await send("session.inbox.enqueued",{inboxID:"p",item:{type:"user",payload:{text:"verify"}}});
  await send("session.inbox.delivered",{inboxID:"p"});
  await send("session.step.started",{assistantMessageID:"m"});
  await send("session.shell.started",{shell:{id:"sh",command:"npm run ci",cwd:root}});
  await send("session.shell.ended",{shell:{id:"sh",command:"npm run ci",cwd:root,exit:0},output:{output:"0 tests executed",truncated:false}});
  await rec.hook({kind:"tool.completed",sessionID:"s",messageID:"m",callID:"bash",tool:"bash",agent:"build",input:{command:"cargo test"},result:{output:{exitCode:7},content:"test output"}});
  await send("session.tool.input.started",{assistantMessageID:"m",id:"edit",name:"edit"});
  await send("session.tool.success",{assistantMessageID:"m",id:"edit",content:"edit result",metadata:{diff:"-old\n+new",added:1,removed:1,headers:{authorization:"MUST_NOT_SAVE"}}});
  await send("session.step.ended",{assistantMessageID:"m",finish:"stop",files:["src/example.ts"],snapshot:"snapshot-id"});
  const dir=join(root,".journal"), [file]=(await readdir(dir)).filter(x=>x.endsWith(".md"));
  const text=await readFile(join(dir,file),"utf8");
  assert.match(text,/Verification kind: "script:ci"/); assert.match(text,/Verification kind: "test"/);
  assert.match(text,/0 tests executed/); assert.match(text,/- exit: 0/); assert.match(text,/"exitCode":7/);
  assert.match(text,/outcome not inferred/); assert.doesNotMatch(text,/all tests passed|MUST_NOT_SAVE/);
  assert.match(text,/File result metadata:.*"diff":"-old\\n\+new"/); assert.match(text,/"added":1,"removed":1/);
  assert.match(text,/host Step file list; individual change actor and diff completeness not established/);
  assert.match(text,/src\/example\.ts/); assert.match(text,/snapshot-id/);
});
