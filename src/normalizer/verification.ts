import type { Fields } from "../schema/record.js";

/** Recognize a small set of unambiguous, direct verification invocations.
 * Never interpret shell syntax, pipelines, variables, wrappers or quoted scripts.
 * The original command and output remain authoritative, even when classified.
 */
export function verification(command: unknown): Fields {
  if (typeof command !== "string" || command.length === 0 || /[^\t A-Za-z0-9_.:/\\@=,+-]/.test(command)) return {};
  const args = command.trim().split(/[\t ]+/);
  const executable = args[0].toLowerCase().replace(/\.(?:exe|cmd)$/, "");
  const sub = args[1];
  let kind: string | undefined;
  if (executable === "cargo" && ["test", "check", "clippy", "build", "fmt"].includes(sub)) kind = sub;
  else if (executable === "openspec" && sub === "validate") kind = "spec validation";
  else if (executable === "npm" && sub === "test") kind = "test";
  else if (executable === "npm" && sub === "run" && ["test", "check", "lint", "build", "ci", "typecheck"].includes(args[2])) kind = `script:${args[2]}`;
  else if (executable === "node" && sub === "--test") kind = "test";
  else if (executable === "pytest") kind = "test";
  else if (executable === "python" && sub === "-m" && ["pytest", "unittest"].includes(args[2])) kind = "test";
  else if (executable === "dotnet" && ["test", "build"].includes(sub)) kind = sub;
  else if (executable === "go" && ["test", "build", "vet"].includes(sub)) kind = sub;
  // Script names are evidence of invocation, not proof of what a project script does.
  return kind ? { "Verification kind": kind, "Verification basis": "direct command pattern; outcome not inferred" } : {};
}
