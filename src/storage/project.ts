import { lstat, mkdir, open, realpath, readFile } from "node:fs/promises";
import { join, isAbsolute, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { git, gitAncestor, gitInfo, hasCode } from "./git.js";
export { hasCode } from "./git.js";
function contains(root: string, directory: string): boolean {
  const rel = relative(root, directory);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** Resolve from the session's verified binding directory, not the server's shared project root. */
export async function resolveJournalRoot(directory: string, advertised: string): Promise<string> {
  if (!isAbsolute(directory)) throw Error("session directory unavailable");
  const scope = await realpath(directory);
  if (!(await lstat(scope)).isDirectory()) throw Error("invalid session directory");
  // A non-Git/global host project may advertise a common ancestor of unrelated
  // sessions. The confirmed working directory is the only independent boundary.
  if (!await gitAncestor(scope)) return scope;
  const reported = (await git(scope, ["rev-parse", "--show-toplevel"])).replace(/\r?\n$/, "");
  if (!isAbsolute(reported)) throw Error("Git worktree root unavailable");
  const top = await realpath(reported);
  if (!contains(top, scope)) throw Error("Git worktree root mismatch");
  // Retain a host-declared nested project only when it actually belongs to
  // this worktree. Never use a sibling, common ancestor, or main worktree.
  if (isAbsolute(advertised)) {
    let candidate: string | undefined;
    try { candidate = await realpath(advertised); } catch { /* use verified worktree */ }
    if (candidate && contains(top, candidate) && contains(candidate, scope)) return candidate;
  }
  return top;
}

export async function prepare(root: string): Promise<{ dir: string; verify: (name: string) => Promise<void>; gitInfo: () => Promise<Record<string, unknown>> }> {
  if (!isAbsolute(root)) throw Error("root unavailable");
  root = await realpath(root);
  const dir = join(root, ".journal");
  await mkdir(dir, { recursive: true });
  const info = await lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(dir) !== dir) throw Error("unsafe journal directory");
  const ignore = join(dir, ".gitignore");
  try { const handle = await open(ignore, "wx", 0o600); try { await handle.writeFile("*\n"); await handle.sync(); } finally { await handle.close(); } }
  catch (e) { if (!hasCode(e, "EEXIST")) throw e; }
  // Another process may have exclusively created the ignore file but not yet
  // finished its first write. Wait briefly for it; never overwrite its contents.
  for (let attempt = 0; ; attempt++) {
    const stat = await lstat(ignore);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error("unsafe ignore file");
    if (stat.size > 0 || attempt >= 30) break;
    await delay(20);
  }
  const gitRepo = await gitAncestor(root);
  if (!gitRepo && (await readFile(ignore, "utf8")).trim() !== "*") throw Error("unverified ignore");
  async function verify(name: string) {
    if (!gitRepo) return;
    const tracked = await git(root, ["ls-files", "-z", "--", ".journal"]);
    if (tracked.length) throw Error("tracked journal");
    for (const path of [".journal/.gitignore", `.journal/${name}`]) await git(root, ["check-ignore", "--quiet", "--", path]);
  }
  return { dir, verify, gitInfo: () => gitRepo ? gitInfo(root) : Promise.resolve({}) };
}
