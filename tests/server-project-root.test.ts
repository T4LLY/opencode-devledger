import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { event } from "../src/normalizer/events.js";
import { Recorder } from "../src/tracking/recorder.js";
import { resolveJournalRoot } from "../src/storage/project.js";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "core.autocrlf=false", "-c", "core.safecrlf=false", ...args], {cwd, encoding:"utf8", windowsHide:true});
}

// Both bindings receive the same global bus events. The host's projectDirectory
// is intentionally shared, while Session Inspector identifies the real directory.
for (const repository of [false, true]) {
  test(`shared advertised root cannot merge ${repository ? "Git" : "non-Git"} project histories`, async t => {
    const root=await realpath(await mkdtemp(join(tmpdir(),"devledger-shared-root-")));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const a=join(root,"a"), b=join(root,"b");
    await Promise.all([mkdir(a),mkdir(b)]);
    if (repository) for (const [dir, name] of [[a,"A"],[b,"B"]]) {
      git(dir,"init","-q");
      await writeFile(join(dir,"tracked.txt"),`${name}_BEFORE\n`);
      git(dir,"add","tracked.txt");
      git(dir,"-c","user.name=Probe","-c","user.email=probe@example.invalid","commit","-qm","initial");
      await writeFile(join(dir,"tracked.txt"),`${name}_AFTER\n`);
    }
    const inspector={get:(id:string)=>({id,directory:id==="a"?a:b})};
    const warnings:string[]=[];
    let hostDiffCalls=0;
    const reader={working:async()=>{hostDiffCalls++; return [{file:"tracked.txt",status:"modified",patch:"WRONG_HOST_SCOPE"}];}};
    const recorders=[a,b].map(directory=>new Recorder({directory,projectDirectory:root,projectID:"shared"},inspector,w=>warnings.push(w),undefined,reader));
    let n=0;
    async function send(sessionID:string, type:string, data:Record<string,unknown>, directory?:string) {
      const e=event({id:`shared-${++n}`,created:Date.now(),type,...(directory?{location:{directory}}:{}),data:{sessionID,...data}});
      assert.ok(e); for (const rec of recorders) await rec.host(e);
    }
    // A wrong envelope must not create a record for B under A.
    await send("b","session.inbox.enqueued",{inboxID:"wrong",item:{type:"user",payload:{text:"WRONG_DIRECTORY"}}},a);
    for (const [id,dir] of [["a",a],["b",b]]) {
      const name=id.toUpperCase();
      await send(id,"session.inbox.enqueued",{inboxID:"p",item:{type:"user",payload:{text:`${name}_PROMPT`}}},dir);
      await send(id,"session.inbox.delivered",{inboxID:"p"},dir);
      await send(id,"session.step.started",{assistantMessageID:"m"},dir);
      await send(id,"session.text.ended",{assistantMessageID:"m",ordinal:0,text:`${name}_FINAL`},dir);
      await send(id,"session.step.ended",{assistantMessageID:"m",finish:"stop",files:repository?["tracked.txt"]:[]},dir);
      // location-less event is routed using Session Inspector.
      await send(id,"session.usage.updated",{tokens:{input:1}});
      await send(id,"session.execution.succeeded",{},dir);
    }
    for (const rec of recorders) await rec.close();
    assert.deepEqual((await readdir(root)).sort(),["a","b"]);
    for (const [dir,name,other] of [[a,"A","B"],[b,"B","A"]]) {
      const journal=join(dir,".journal"), names=(await readdir(journal)).filter(x=>x.endsWith(".md"));
      assert.equal(names.length,1);
      const md=await readFile(join(journal,names[0]),"utf8");
      assert.match(md,new RegExp(`${name}_PROMPT`));
      assert.match(md,new RegExp(`# Result[\\s\\S]*${name}_FINAL`));
      assert.match(md,/Journal project root/);
      assert.match(md,/Session directory/);
      assert.doesNotMatch(md,new RegExp(`${other}_PROMPT|${other}_FINAL|${other}_AFTER|WRONG_DIRECTORY|WRONG_HOST_SCOPE`));
      if(repository) assert.match(md,new RegExp(`\\+${name}_AFTER`));
    }
    assert.equal(hostDiffCalls,0);
    assert.equal(warnings.filter(x=>x==="journal-root-corrected").length,2);
  });
}

test("project resolution retains a valid nested Git project but rejects a shared ancestor or main worktree", async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),"devledger-worktree-root-")));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const main=join(root,"main"), nested=join(main,"nested"), worktree=join(root,"worktree");
  await mkdir(nested,{recursive:true});
  git(main,"init","-q");
  await writeFile(join(nested,"file.txt"),"initial\n");
  git(main,"add",".");
  git(main,"-c","user.name=Probe","-c","user.email=probe@example.invalid","commit","-qm","initial");
  git(main,"worktree","add","--detach",worktree,"HEAD");
  assert.equal(await resolveJournalRoot(nested,nested),nested);
  assert.equal(await resolveJournalRoot(nested,main),main);
  assert.equal(await resolveJournalRoot(nested,root),main);
  assert.equal(await resolveJournalRoot(worktree,main),await realpath(worktree));
  await assert.rejects(resolveJournalRoot("relative",main));
});
