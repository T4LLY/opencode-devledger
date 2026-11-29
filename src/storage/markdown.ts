import { localDate, type Entry, type RecordIdentity } from "../schema/record.js";

export function rawBlock(text: string): string {
  let longest = 2;
  for (const match of text.matchAll(/~+/g)) longest = Math.max(longest, match[0].length);
  const fence = "~".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}\n\n`;
}
export function header(r: RecordIdentity): string {
  return `# ${localDate(r.created)}\n\n`;
}
export function conversation(entry: Entry): string {
  return entry.texts.map(text =>
    `## ${new Date(entry.at).toISOString()} ${entry.speaker.replace(/[\r\n\u0000-\u001f]/g, " ")}\n\n${rawBlock(text)}`
  ).join("");
}
