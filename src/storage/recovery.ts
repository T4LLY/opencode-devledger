import { lstat, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { digest } from "../schema/record.js";
import { hasCode } from "./project.js";

type VerifiedDirectory = { dir: string; verify: (name: string) => Promise<void> };

/** Called only under the record lock, with a verified complete prefix. */
export async function recoverTail(project: VerifiedDirectory, path: string, hash: string, bytes: Buffer, offset: number): Promise<void> {
  const tail = bytes.subarray(offset);
  // Preserve every observed byte before truncating the incomplete frame. A
  // content-addressed backup also makes a crash between backup and truncate safe.
  const name = `${hash}-${digest(tail)}.partial`;
  await project.verify(name);
  const backup = join(project.dir, name);
  try {
    const f = await open(backup, "wx", 0o600);
    try { await f.writeFile(tail); await f.sync(); } finally { await f.close(); }
  } catch (error) {
    if (!hasCode(error, "EEXIST")) throw error;
    const stat = await lstat(backup);
    if (!stat.isFile() || stat.isSymbolicLink() || !(await readFile(backup)).equals(tail)) throw Error("unsafe or incomplete recovery backup");
    // A previous process may have died before syncing a complete backup.
    const f = await open(backup, "r+");
    try { await f.sync(); } finally { await f.close(); }
  }
  const file = await open(path, "r+");
  try {
    if (!(await file.readFile()).equals(bytes)) throw Error("journal changed during recovery");
    await file.truncate(offset);
    await file.sync();
  } finally { await file.close(); }
}
