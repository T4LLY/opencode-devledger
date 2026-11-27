import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm, appendFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Journal } from "../src/storage/journal.js";
import { rawBlock, frame } from "../src/storage/markdown.js";
import { recordName, type Entry, type Category } from "../src/schema/record.js";
const r={session:"s",message:"m",created:Date.UTC(2026,10,27)};
const text="日本語\r\n# Result\n  ~~~~~\r\n```\n末尾";
const entry: Entry={id:"evt_1",section:"Prompt",fields:{Source:"test"},texts:[text]};
const append=(id:string):Entry=>({id,section:"Timeline",category:"Assistant",fields:{},texts:[id]});
test("byte exact fenced content, persistent dedup, cross-day identity, partial tail protection",async t=>{
  const root=await mkdtemp(join(tmpdir(),"devledger-")); t.after(()=>rm(root,{recursive:true,force:true}));
  const j=new Journal(root), file=join(root,".journal",recordName(r));
  await j.write(r,entry,true);
  const original=await readFile(file);
  assert.ok(original.includes(Buffer.from(text)));
  assert.ok(rawBlock(text).includes("~~~~~~text"));
  assert.equal(await readFile(join(root,".journal",".gitignore"),"utf8"),"*\n");
  await new Journal(root).write({...r,created:r.created+86400000},entry,true);
  assert.deepEqual(await readFile(file),original);
  assert.deepEqual(await j.lookup(r.session,r.message),r);
  await Promise.all([new Journal(root).write(r,append("evt_2")),new Journal(root).write(r,append("evt_3"))]);
  const full=await readFile(file,"utf8"); assert.match(full,/evt_2/);assert.match(full,/evt_3/);
  await appendFile(file,"<!-- partial"); const corrupt=await readFile(file);
  await assert.rejects(j.write(r,append("evt_4"))); assert.deepEqual(await readFile(file),corrupt);
});
test("Git ignores journal and tracked journal blocks subsequent writes",async t=>{
  const root=await mkdtemp(join(tmpdir(),"devledger-git-")); t.after(()=>rm(root,{recursive:true,force:true}));
  execFileSync("git",["init","-q"],{cwd:root});
  const j=new Journal(root); await j.write(r,entry,true);
  assert.equal(execFileSync("git",["status","--porcelain"],{cwd:root,encoding:"utf8"}),"");
  // This deliberately tracks an ignored file to test refusal, not EOL conversion.
  execFileSync("git",["-c","core.autocrlf=false","-c","core.safecrlf=false","add","-f",`.journal/${recordName(r)}`],{cwd:root});
  await assert.rejects(j.write(r,append("evt_2")),/tracked journal/);
  const other=join(root,".journal",".gitignore");await writeFile(other,"!*.md\n");
  await assert.rejects(j.write({...r,message:"other"},entry,true));
});

// An actual schema-1 frame with a category that is no longer generated must
// still be accepted by the persistence reader without migrating its bytes.
test("legacy detailed record is preserved when a new conversation is appended",async t=>{
  const root=await mkdtemp(join(tmpdir(),"devledger-legacy-")); t.after(()=>rm(root,{recursive:true,force:true}));
  const j=new Journal(root), path=join(root,".journal",recordName(r));
  await j.write(r,entry,true);
  await appendFile(path,frame({id:"legacy-tool",section:"Timeline",category:"Shell" as Category,fields:{Source:"old-version"},texts:["LEGACY_DETAIL\r\n"]}));
  const before=await readFile(path);assert.deepEqual(await j.lookup(r.session,r.message),r);
  await j.write(r,append("NEW_CONVERSATION"));
  const after=await readFile(path);assert.deepEqual(after.subarray(0,before.length),before);
  assert.match(after.toString(),/LEGACY_DETAIL/);assert.match(after.toString(),/NEW_CONVERSATION/);
});
