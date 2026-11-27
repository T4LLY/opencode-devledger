import { digest, identityHash, type Entry, type RecordIdentity } from "../schema/record.js";

export function rawBlock(text: string): string {
  let longest = 2;
  for (const match of text.matchAll(/~+/g)) longest = Math.max(longest, match[0].length);
  const fence = "~".repeat(longest + 1);
  return `- Bytes: ${Buffer.byteLength(text, "utf8")}\n\n${fence}text\n${text}\n${fence}\n\n`;
}
export function header(r: RecordIdentity): string {
  return `---\nschema: 1\nid: ${identityHash(r)}\nsession: ${JSON.stringify(r.session)}\nmessage: ${JSON.stringify(r.message)}\ncreated: ${JSON.stringify(new Date(r.created).toISOString())}\n---\n\n`;
}
export function frame(entry: Entry): Buffer {
  let body = `# ${entry.section}\n\n`;
  if (entry.category) body += `## ${entry.category}\n\n`;
  for (const [name, value] of Object.entries({ "Event ID": entry.id, ...entry.fields })) {
    if (value !== undefined) body += `- ${name}: ${JSON.stringify(value)}\n`;
  }
  body += "\n";
  for (const text of entry.texts ?? []) body += rawBlock(text);
  const bytes = Buffer.from(body, "utf8");
  return Buffer.concat([Buffer.from(`<!-- devledger:frame ${bytes.length} ${digest(bytes)} ${digest(entry.id)} -->\n`), bytes]);
}
/** Read only self-generated persistence framing; not a Markdown search parser. */
export interface Inspection { ids: Set<string>; partialOffset?: number }
export function inspect(bytes: Buffer, r: RecordIdentity): Inspection {
  const end = bytes.indexOf("\n---\n\n", 4);
  if (end < 0) throw Error("incomplete header");
  const prefix = bytes.subarray(0, end + 6).toString("utf8");
  const expected = header(r).split("\ncreated:")[0];
  if (!prefix.startsWith(expected + "\ncreated:") || !/^created: "[^"\r\n]+"\n---\n\n$/.test(prefix.slice(expected.length + 1))) throw Error("record identity collision or invalid header");
  let offset = end + 6;
  const ids = new Set<string>();
  while (offset < bytes.length) {
    const nl = bytes.indexOf(10, offset);
    if (nl < 0) throw Error("partial frame");
    const m = /^<!-- devledger:frame (\d+) ([a-f0-9]{64}) ([a-f0-9]{64}) -->$/.exec(bytes.subarray(offset, nl).toString());
    if (!m) throw Error("invalid frame");
    const size = Number(m[1]);
    if (!Number.isSafeInteger(size) || size <= 0 || ids.has(m[3])) throw Error("invalid frame size or duplicate");
    if (size > bytes.length - nl - 1) {
      // Only recover after a complete, verified initial frame and a full valid
      // marker. Unknown corruption, an incomplete header or marker is fatal.
      if (!ids.size) throw Error("incomplete initial frame");
      return { ids, partialOffset: offset };
    }
    const body = bytes.subarray(nl + 1, nl + 1 + size);
    if (digest(body) !== m[2] || ids.has(m[3])) throw Error("invalid frame checksum or duplicate");
    ids.add(m[3]); offset = nl + 1 + size;
  }
  if (!ids.size) throw Error("missing initial frame");
  return { ids };
}
