import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
export function hasCode(error: unknown, code: string | number): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true; } catch (e) { if (hasCode(e, "ENOENT")) return false; throw e; }
}
export async function gitAncestor(root: string): Promise<boolean> {
  for (let p = root;; p = dirname(p)) {
    if (await exists(join(p, ".git"))) return true;
    if (dirname(p) === p) return false;
  }
}
function gitEnvironment(): NodeJS.ProcessEnv {
  // Inherited GIT_DIR/WORK_TREE/INDEX_FILE/etc. must not redirect a project
  // inspection. This is local to the child; the host environment is unchanged.
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
}
export async function git(root: string, args: string[]): Promise<string> {
  const result = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", ...args], {
    cwd:root, env:gitEnvironment(), encoding:"utf8", windowsHide:true, maxBuffer:8*1024*1024, timeout:15000,
  });
  return result.stdout;
}
