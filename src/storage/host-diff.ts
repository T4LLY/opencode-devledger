import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ObservationLocation, VcsDiffReader } from "@t4lly/opencode-version-adapter";
import type { Fields } from "../schema/record.js";

const basis = "host VCS working diff observed after Step; not Session Snapshot or individual AI authorship";
function scopedPath(root: string, file: unknown): string | undefined {
  if (typeof file !== "string" || !file || file.includes("\0")) return undefined;
  const rel = relative(root,resolve(root,file));
  if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`) || rel.split(sep).some(p => p.toLowerCase() === ".journal" || p.toLowerCase() === ".git")) return undefined;
  return process.platform === "win32" ? rel.toLowerCase() : rel;
}
export async function observeHostDiff(reader: VcsDiffReader, location: ObservationLocation, files: unknown[], gitFields: Fields): Promise<{fields: Fields; texts: string[]}> {
  const fields: Fields = { "File observation basis":basis };
  // The native API's relative path base was measured only for a root binding.
  // The existing Git observer remains the fallback for nested scopes and active filters.
  if (relative(location.projectDirectory,location.directory) !== "" || gitFields["Git root matches project"] !== true || !["observed scoped Git patch and numstat","empty scoped Git diff; not proof of no file changes"].includes(String(gitFields["Git diff status"]))) return {fields:{...fields,"Host VCS status":"not requested: scope or working-tree Git observation unavailable"},texts:[]};
  try {
    const allowed = new Set(files.map(f=>scopedPath(location.projectDirectory,f)).filter(f=>f!==undefined));
    const entries = await reader.working();
    const texts: string[] = [], metadata: Fields[] = [];
    for (const e of entries) {
      const file = scopedPath(location.projectDirectory,e.file);
      if (!file || !allowed.has(file)) continue;
      // Do not accept cross-file rename/copy patches under a single path claim.
      const patch = ["added","deleted","modified"].includes(e.status??"") ? e.patch : undefined;
      metadata.push({file:e.file,status:e.status,additions:e.additions,deletions:e.deletions,patchBlock:patch===undefined?undefined:texts.length+1});
      if (patch !== undefined) texts.push(patch);
    }
    return { fields:{...fields,"Host VCS status":"observed working diff for matching Step files; completeness unknown","Host VCS observed at":new Date().toISOString(),"Host VCS files":metadata},texts };
  } catch { return {fields:{...fields,"Host VCS status":"unavailable"},texts:[]}; }
}
