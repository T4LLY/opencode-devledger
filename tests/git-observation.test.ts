import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { observeGitChanges } from "../src/storage/git.js";
import { Recorder } from "../src/tracking/recorder.js";
import { event } from "../src/normalizer/events.js";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "core.autocrlf=false", "-c", "core.safecrlf=false", ...args], { cwd, encoding: "utf8", windowsHide: true });
}
async function repository() {
  const root = await mkdtemp(join(tmpdir(), "devledger-git-observation-"));
  const project = join(root, "project");
  await mkdir(project);
  git(root, "init", "-q");
  await writeFile(join(root, "outside.txt"), "outside before\n");
  await writeFile(join(project, "tracked.txt"), "before\n");
  await writeFile(join(project, "staged.txt"), "staged before\n");
  git(root, "add", ".");
  git(root, "-c", "user.name=Probe", "-c", "user.email=probe@example.invalid", "commit", "-qm", "initial");
  return {root, project};
}

test("Git patch and numstat are scoped to the project and preserve observed content without modifying the index", async t => {
  const {root, project} = await repository(); t.after(() => rm(root, {recursive:true, force:true}));
  await writeFile(join(root, "outside.txt"), "OUTSIDE_SECRET\n");
  await writeFile(join(project, "tracked.txt"), "after\n日本語\n");
  await writeFile(join(project, "staged.txt"), "staged after\n");
  git(project, "add", "staged.txt");
  await writeFile(join(project, "untracked.txt"), "UNTRACKED_SECRET\n");
  // Even a tracked journal must be excluded from this supplemental observation.
  await mkdir(join(project, ".journal"));
  await writeFile(join(project, ".journal", "old.md"), "JOURNAL_SECRET\n");
  git(project, "add", ".journal/old.md");
  const index = await readFile(join(root, ".git", "index"));
  const before = git(root, "rev-parse", "HEAD").trim();
  const observed = await observeGitChanges(project);
  assert.equal(observed.fields["Git commit"], before);
  assert.equal(observed.fields["Git diff status"], "observed scoped Git patch and numstat");
  assert.match(observed.texts[1], /2\t1\ttracked\.txt/);
  assert.match(observed.texts[1], /\+日本語/);
  assert.match(observed.texts[0], /\+staged after/);
  assert.doesNotMatch(observed.texts.join("\n"), /OUTSIDE_SECRET|UNTRACKED_SECRET|JOURNAL_SECRET|\.journal/);
  assert.match(String(observed.fields["File observation basis"]), /not individual AI authorship/);
  assert.deepEqual(await readFile(join(root, ".git", "index")), index);
});

test("configured clean filters restrict observation to the index; non-Git and unborn repositories report unavailable", async t => {
  const {root, project} = await repository(); t.after(() => rm(root, {recursive:true, force:true}));
  await writeFile(join(project, "staged.txt"), "indexed\n"); git(project, "add", "staged.txt");
  git(root, "config", "filter.probe.clean", "never-run-this-command");
  await writeFile(join(project, ".gitattributes"), "tracked.txt filter=probe\n");
  await writeFile(join(project, "tracked.txt"), "WORKTREE_ONLY\n");
  git(root, "config", "diff.external", "never-run-this-command");
  const observed = await observeGitChanges(project);
  assert.match(String(observed.fields["Git comparison"]), /index only/);
  assert.equal(observed.fields["Git diff status"], "partial Git observation");
  assert.match(observed.texts[0], /\+indexed/);
  assert.doesNotMatch(observed.texts[0], /WORKTREE_ONLY/);
  const empty = await mkdtemp(join(tmpdir(), "devledger-git-unborn-")); t.after(() => rm(empty, {recursive:true, force:true}));
  assert.equal((await observeGitChanges(empty)).fields["Git diff status"], "not a Git project");
  git(empty, "init", "-q");
  assert.equal((await observeGitChanges(empty)).fields["Git diff status"], "base commit unavailable");
});

test("Step file observation appends a separate Git event only to its established prompt owners", async t => {
  const {root, project} = await repository(); t.after(() => rm(root, {recursive:true, force:true}));
  const recorder = new Recorder({directory:project,projectDirectory:project,projectID:"p"},{get:id=>({id,directory:project})},()=>{});
  let n = 0;
  async function send(type:string,data:Record<string,unknown>) {
    const e = event({type,id:`git-e${++n}`,created:Date.now(),location:{directory:project},data:{sessionID:"s",...data}});
    assert.ok(e); await recorder.host(e);
  }
  await send("session.inbox.enqueued", {inboxID:"p",item:{type:"user",payload:{text:"change"}}});
  await send("session.inbox.delivered", {inboxID:"p"});
  await send("session.step.started", {assistantMessageID:"m"});
  await writeFile(join(project,"tracked.txt"), "after step\n");
  await send("session.step.ended", {assistantMessageID:"m",finish:"stop",files:["tracked.txt"]});
  const dir = join(project,".journal"), [file] = (await readdir(dir)).filter(x=>x.endsWith(".md"));
  const text = await readFile(join(dir,file),"utf8");
  assert.match(text,/## Git\n/); assert.match(text,/git-e4:git/); assert.match(text,/\+after step/);
  assert.match(text,/not individual AI authorship/);
  assert.equal(git(root,"status","--porcelain")," M project/tracked.txt\n");
});


test("staged and unstaged observations do not cancel changes that reverse each other", async t => {
  const {root, project} = await repository(); t.after(() => rm(root, {recursive:true, force:true}));
  await writeFile(join(project, "tracked.txt"), "staged intermediate\n");
  git(project, "add", "tracked.txt");
  await writeFile(join(project, "tracked.txt"), "before\n");
  const observed = await observeGitChanges(project);
  assert.deepEqual(observed.fields["Git output order"], ["Git staged diff", "Git unstaged diff"]);
  assert.match(observed.texts[0], /\+staged intermediate/);
  assert.match(observed.texts[1], /-staged intermediate/);
});


test("registered but unused filters do not suppress scoped working-tree diffs", async t => {
  const {root, project} = await repository(); t.after(() => rm(root, {recursive:true, force:true}));
  // Git for Windows can register LFS globally without any applicable paths.
  // Use a required invalid command to ensure it cannot silently run.
  git(root, "config", "filter.probe.clean", "never-run-this-command");
  git(root, "config", "filter.probe.process", "never-run-this-command");
  git(root, "config", "filter.probe.required", "true");
  await writeFile(join(root, ".gitattributes"), "outside.txt filter=probe\n");
  await writeFile(join(root, "outside.txt"), "OUTSIDE_SECRET\n");
  await writeFile(join(project, "tracked.txt"), "working tree observed\n");
  const config = await readFile(join(root, ".git", "config"));
  const observed = await observeGitChanges(project);
  assert.equal(observed.fields["Git diff status"], "observed scoped Git patch and numstat");
  assert.deepEqual(observed.fields["Git output order"], ["Git unstaged diff"]);
  assert.match(observed.texts[0], /\+working tree observed/);
  assert.doesNotMatch(observed.texts[0], /OUTSIDE_SECRET/);
  assert.deepEqual(await readFile(join(root, ".git", "config")), config);
  // The same driver, now applied to a tracked file inside the scope, must
  // still cause conservative index-only observation.
  await writeFile(join(project, ".gitattributes"), "tracked.txt filter=probe\n");
  const restricted = await observeGitChanges(project);
  assert.equal(restricted.fields["Git diff status"], "partial Git observation");
  assert.equal(restricted.fields["Git unstaged diff"], "unavailable: configured content filters");
  assert.deepEqual(restricted.texts, []);
});
