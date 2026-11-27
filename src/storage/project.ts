import { execFile } from "node:child_process";
import { lstat, mkdir, open, realpath, readFile } from "node:fs/promises";
import { dirname, join, isAbsolute } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
const exec = promisify(execFile);
export function hasCode(error: unknown, code: string): boolean { return typeof error === "object" && error !== null && "code" in error && error.code === code; }
async function exists(path: string): Promise<boolean> { try { await lstat(path); return true; } catch (e) { if (hasCode(e, "ENOENT")) return false; throw e; } }
async function git(root: string, args: string[]) { return (await exec("git", args, { cwd: root, windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 15000 })).stdout; }
async function gitAncestor(root: string): Promise<boolean> {
  for (let p = root;; p = dirname(p)) { if (await exists(join(p, ".git"))) return true; if (dirname(p) === p) return false; }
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
  async function gitInfo() {
    if (!gitRepo) return {};
    const result: Record<string, unknown> = {};
    try { result["Git branch"] = (await git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"])).trim(); } catch { /* detached/unavailable */ }
    try { result["Git commit"] = (await git(root, ["rev-parse", "HEAD"])).trim(); } catch { /* unborn/unavailable */ }
    return result;
  }
  return { dir, verify, gitInfo };
}
