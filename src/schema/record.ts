import { createHash } from "node:crypto";
export interface RecordIdentity { session: string; message: string; created: number }
export const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const identityHash = (r: RecordIdentity) => digest(JSON.stringify([r.session, r.message])).slice(0, 16);
export function localDate(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export const recordName = (r: RecordIdentity) => `${localDate(r.created)}-${identityHash(r)}.md`;
export const key = (...parts: string[]) => JSON.stringify(parts);
export type Fields = Record<string, unknown>;
export type Section = "Prompt" | "Timeline" | "Result" | "Statistics";
export type Category = "Assistant" | "Tool" | "Shell" | "File Read" | "File Modified" | "Skill" | "Subagent" | "Error" | "Retry" | "Compaction" | "Execution" | "Input" | "Step" | "Model" | "Permission" | "Question" | "Git" | "MCP" | "Search";
export interface Entry {
  id: string; section: Section; category?: Category; fields: Fields; texts?: readonly string[];
}
