import { lstat, mkdir, open, realpath, readFile } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { git, gitAncestor, gitInfo, hasCode } from "./git.js";
export { hasCode } from "./git.js";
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
