import { execFile } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";
import type { Fields } from "../schema/record.js";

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
async function bytes(root: string, args: string[], input?: Buffer): Promise<Buffer> {
  const command = exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", ...args], {
    cwd: root, env: gitEnvironment(), encoding: "buffer", windowsHide: true,
    maxBuffer: 8 * 1024 * 1024, timeout: 15000,
  });
  if (input !== undefined) {
    // execFile does not accept an input option. Write NUL-delimited paths to
    // stdin, avoiding command-line length limits and filename quoting issues.
    let inputError: Error | undefined;
    const stdin = command.child.stdin;
    if (!stdin) throw Error("Git stdin unavailable");
    stdin.on("error", e => { inputError = e; });
    stdin.end(input);
    const result = await command;
    if (inputError) throw inputError;
    return result.stdout;
  }
  return (await command).stdout;
}
export async function git(root: string, args: string[]): Promise<string> {
  return (await bytes(root, args)).toString("utf8");
}
export async function gitInfo(root: string): Promise<Fields> {
  const result: Fields = {};
  try { result["Git branch"] = (await git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"])).trim(); } catch { /* detached/unavailable */ }
  try { result["Git commit"] = (await git(root, ["rev-parse", "--verify", "HEAD"])).trim(); } catch { /* unborn/unavailable */ }
  return result;
}
export interface GitObservation { fields: Fields; texts: string[] }
const basis = "Git diff observed after Step; includes pre-existing and concurrent changes; not individual AI authorship or a Step delta";
function nulFields(buffer: Buffer): string[] {
  if (!buffer.length) return [];
  const text = buffer.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(buffer) || !text.endsWith("\0")) throw Error("invalid Git NUL output");
  return text.slice(0, -1).split("\0");
}
// Undefined means an applicable filter: only the staged diff is safe to
// observe. Registered but unused drivers (e.g. a global Git LFS setup) do
// not justify omitting unrelated tracked working-tree changes.
async function workingTreeFilterOptions(root: string, paths: string[]): Promise<string[] | undefined> {
  let keys: string[];
  try {
    keys = nulFields(await bytes(root, ["config", "-z", "--name-only", "--get-regexp", "^filter\\..*\\.(clean|process|required)$"]));
  } catch (e) { if (hasCode(e, 1)) return []; throw e; }
  const names = new Set<string>();
  for (const key of keys) {
    const match = /^filter\.([A-Za-z0-9_.-]+)\.(clean|process|required)$/.exec(key);
    if (!match) throw Error("unverified Git filter driver name");
    names.add(match[1]);
  }
  if (!names.size) return [];
  const input = await bytes(root, ["ls-files", "-z", "--cached", ...paths]);
  const tracked = nulFields(input);
  if (tracked.length) {
    const attrs = nulFields(await bytes(root, ["check-attr", "-z", "--stdin", "filter"], input));
    if (attrs.length !== tracked.length * 3) throw Error("incomplete Git attributes");
    for (let i = 0; i < tracked.length; i++) {
      const offset = i * 3;
      if (attrs[offset] !== tracked[i] || attrs[offset + 1] !== "filter") throw Error("unverified Git attribute path");
      // A configured driver with a matching name may transform the content.
      // Do not read its working-tree diff, even with drivers disabled.
      if (names.has(attrs[offset + 2])) return undefined;
    }
  }
  // Defense in depth: disable known drivers for the actual diff so a change
  // in attributes after inspection cannot invoke these external commands.
  // This is per child invocation; no Git configuration is written.
  return [...names].flatMap(name => ["-c", `filter.${name}.clean=`, "-c", `filter.${name}.process=`, "-c", `filter.${name}.required=false`]);
}
export async function observeGitChanges(root: string): Promise<GitObservation> {
  const fields: Fields = { "File observation basis": basis, "Git observed at": new Date().toISOString(), "Git scope": "project subtree", "Git excluded": [".journal", "untracked files", "submodules", "binary patch bodies"] };
  const unavailable = (reason: string): GitObservation => ({ fields: { ...fields, "Git diff status": reason }, texts: [] });
  try {
    if (!isAbsolute(root)) return unavailable("project root unavailable");
    root = await realpath(root);
    if (!await gitAncestor(root)) return unavailable("not a Git project");
    try {
      const top = await realpath((await git(root,["rev-parse","--show-toplevel"])).trim());
      fields["Git root matches project"] = relative(root,top) === "";
    } catch { fields["Git root matches project"] = false; }
    const info = await gitInfo(root);
    Object.assign(fields, info);
    const commit = info["Git commit"];
    if (typeof commit !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) return unavailable("base commit unavailable");
    const texts: string[] = [], order: string[] = [];
    const args = ["--patch", "--numstat", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--ignore-submodules=all", "--relative", "--no-prefix"];
    const paths = ["--", ".", ":(exclude).journal", ":(exclude).journal/**"];
    async function capture(label: string, command: string[], options: string[] = []): Promise<boolean> {
      try {
        const output = await bytes(root, [...options, "diff", ...args, ...command, ...paths]);
        const text = output.toString("utf8");
        if (!Buffer.from(text, "utf8").equals(output)) {
          fields[label] = "non-UTF-8 Git output; raw text unavailable";
          return false;
        }
        fields[label] = output.length ? "observed patch and numstat" : "empty scoped Git diff; not proof of no file changes";
        if (output.length) { texts.push(text); order.push(label); }
        return true;
      } catch {
        fields[label] = "Git observation failed or exceeded command limits (15s / 8 MiB)";
        return false;
      }
    }
    const staged = await capture("Git staged diff", ["--cached", commit]);
    let unstaged = false;
    try {
      const options = await workingTreeFilterOptions(root, paths);
      const cached = options === undefined;
      fields["Git comparison"] = cached ? "base commit to index only; configured content filters prevent working-tree inspection" : "base commit to index and index to tracked working tree; separate non-atomic observations";
      if (cached) fields["Git unstaged diff"] = "unavailable: configured content filters";
      else unstaged = await capture("Git unstaged diff", [], options);
    } catch { fields["Git unstaged diff"] = "unavailable: content filter configuration not verified"; }
    fields["Git output order"] = order;
    fields["Git diff status"] = staged && unstaged ? (texts.length ? "observed scoped Git patch and numstat" : "empty scoped Git diff; not proof of no file changes") : staged || unstaged ? "partial Git observation" : "Git diff unavailable";
    return { fields, texts };
  } catch {
    // A failed/timed-out/oversized command is not evidence of an empty diff.
    return unavailable("Git observation failed or exceeded command limits (15s / 8 MiB)");
  }
}
