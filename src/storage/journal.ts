import { lstat, mkdir, open, readdir, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { identityHash, key, recordName, type Entry, type RecordIdentity } from "../schema/record.js";
import { conversation, header } from "./markdown.js";
import { hasCode, prepare } from "./project.js";

interface OwnedRecord {
  name: string; hash: string; size: number; dev: number; ino: number; mtimeMs: number; ids: Set<string>;
}

/** A live recorder only appends to records it created. No persistent index or framing. */
export class Journal {
  private readonly owned = new Map<string, OwnedRecord>();
  constructor(private readonly root: string) {}
  async write(record: RecordIdentity, entry: Entry, create = false): Promise<boolean> {
    const body = conversation(entry);
    // Empty prompts still create their own file; other empty observations do not.
    if (!body && !create) return false;
    const identity = key(record.session, record.message);
    const prior = this.owned.get(identity);
    if (!create && !prior) return false;
    if (create && prior) return false;
    if (prior?.ids.has(entry.id)) return false;
    const project = await prepare(this.root);
    const hash = prior?.hash ?? identityHash(record);
    const lock = join(project.dir, `${hash}.lock`);
    await project.verify(`${hash}.lock`);
    for (let attempt = 0;; attempt++) {
      try { await mkdir(lock); break; }
      catch (e) { if (!hasCode(e, "EEXIST") || attempt >= 30) throw Error("record lock unavailable; never steal stale lock"); await delay(100); }
    }
    try {
      const owned = this.owned.get(identity);
      if (create) {
        // Check across dates before claiming a record. Never open an existing
        // legacy or compact file for writing after restart or in another instance.
        if (owned || (await readdir(project.dir)).some(n => /^\d{4}-\d{2}-\d{2}-[a-f0-9]{16}\.md$/.test(n) && n.endsWith(`-${hash}.md`))) return false;
        const name = recordName(record);
        await project.verify(name);
        const f = await open(join(project.dir, name), "wx", 0o600);
        try {
          await f.writeFile(header(record) + body, "utf8"); await f.sync();
          const {size, dev, ino, mtimeMs} = await f.stat();
          this.owned.set(identity, {name, hash, size, dev, ino, mtimeMs, ids: new Set([entry.id])});
        } finally { await f.close(); }
        return true;
      }
      if (!owned || owned.ids.has(entry.id)) return false;
      await project.verify(owned.name);
      const path = join(project.dir, owned.name);
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== owned.size || stat.dev !== owned.dev || stat.ino !== owned.ino || stat.mtimeMs !== owned.mtimeMs) throw Error("journal changed outside recorder");
      // r+ does not create a file if it disappears between checks.
      const f = await open(path, "r+");
      try {
        const current = await f.stat();
        if (current.size !== owned.size || current.dev !== owned.dev || current.ino !== owned.ino || current.mtimeMs !== owned.mtimeMs) throw Error("journal changed outside recorder");
        const bytes = Buffer.from(body, "utf8");
        let offset = 0;
        while (offset < bytes.length) {
          const {bytesWritten} = await f.write(bytes, offset, bytes.length - offset, owned.size + offset);
          if (!bytesWritten) throw Error("journal write made no progress");
          offset += bytesWritten;
        }
        await f.sync();
        const next = await f.stat();
        owned.size = next.size; owned.mtimeMs = next.mtimeMs; owned.ids.add(entry.id);
      } finally { await f.close(); }
      return true;
    } catch (error) {
      // Never try to repair or append after an uncertain/partial write.
      this.owned.delete(identity);
      throw error;
    } finally { await rmdir(lock); }
  }
}
