import { lstat, mkdir, open, readFile, readdir, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { digest, identityHash, recordName, type Entry, type RecordIdentity } from "../schema/record.js";
import { frame, header, inspect } from "./markdown.js";
import { recoverTail } from "./recovery.js";
import { hasCode, prepare } from "./project.js";

export class Journal {
  constructor(private readonly root: string, private readonly warn: (code: string) => void = () => {}) {}
  async lookup(session: string, message: string): Promise<RecordIdentity | undefined> {
    const r={session,message,created:0}, hash=identityHash(r), dir=join(this.root,".journal");
    let names: string[];
    try { if (!(await lstat(dir)).isDirectory() || (await lstat(dir)).isSymbolicLink()) return undefined; names=await readdir(dir); } catch(e) { if(hasCode(e,"ENOENT")) return undefined; throw e; }
    const matches=names.filter(n=>/^\d{4}-\d{2}-\d{2}-[a-f0-9]{16}\.md$/.test(n)&&n.endsWith(`-${hash}.md`));
    if(!matches.length) return undefined;
    if(matches.length!==1) throw Error("ambiguous record identity");
    const path=join(dir,matches[0]), info=await lstat(path);
    if(!info.isFile()||info.isSymbolicLink()) throw Error("unsafe record file");
    const bytes=await readFile(path); inspect(bytes,r);
    const created=Date.parse(/^created: "([^"]+)"$/m.exec(bytes.toString("utf8"))?.[1]??"");
    if(!Number.isFinite(created)) throw Error("invalid record creation time");
    return {session,message,created};
  }
  /** True only when this call durably appended a new frame under the record lock. */
  async write(record: RecordIdentity, entry: Entry, create = false): Promise<boolean> {
    const project = await prepare(this.root);
    const hash = identityHash(record);
    const lock = join(project.dir, `${hash}.lock`);
    await project.verify(`${hash}.lock`);
    for (let attempt = 0;; attempt++) {
      try { await mkdir(lock); break; }
      catch (e) { if (!hasCode(e, "EEXIST") || attempt >= 30) throw Error("record lock unavailable; never steal stale lock"); await delay(100); }
    }
    try {
      const matches = (await readdir(project.dir)).filter(n => /^\d{4}-\d{2}-\d{2}-[a-f0-9]{16}\.md$/.test(n) && n.endsWith(`-${hash}.md`));
      if (matches.length > 1) throw Error("ambiguous record identity");
      const name = matches[0] ?? recordName(record);
      await project.verify(name);
      const path = join(project.dir, name);
      if (matches.length === 0) {
        if (!create) throw Error("record missing");
        const entryWithGit = { ...entry, fields: { ...entry.fields, ...await project.gitInfo() } };
        const f = await open(path, "wx", 0o600);
        try { await f.writeFile(Buffer.concat([Buffer.from(header(record)), frame(entryWithGit)])); await f.sync(); } finally { await f.close(); }
        return true;
      }
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw Error("unsafe record file");
      const bytes = await readFile(path);
      const inspection = inspect(bytes, record);
      if (inspection.partialOffset !== undefined) {
        await recoverTail(project, path, hash, bytes, inspection.partialOffset);
        this.warn("journal-partial-tail-recovered");
      }
      if (inspection.ids.has(digest(entry.id))) return false;
      const f = await open(path, "a");
      try { await f.writeFile(frame(entry)); await f.sync(); } finally { await f.close(); }
      return true;
    } finally { await rmdir(lock); }
  }
}
