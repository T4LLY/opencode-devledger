import type { Category, Fields } from "../schema/record.js";
import { obj, str, pick, safe, list, textValue } from "./values.js";
export interface HostEvent { id: string; type: string; session: string; created: number; durable: Fields; data: Fields; location?: { directory: string; workspaceID?: string } }
const supported = new Set([
  "session.created", "session.forked", "session.moved", "session.inbox.enqueued", "session.inbox.delivered", "session.inbox.cancelled", "session.inbox.delivery.changed",
  "session.execution.started", "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted",
  "session.usage.updated", "session.step.started", "session.step.ended", "session.step.failed", "session.text.started", "session.text.delta", "session.text.ended",
  "session.tool.input.started", "session.tool.progress", "permission.asked", "permission.replied", "form.created", "form.replied", "form.cancelled", "session.tool.called", "session.tool.success", "session.tool.failed", "session.shell.started", "session.shell.ended", "session.skill.activated", "session.retry.scheduled", "session.compaction.started", "session.compaction.ended", "session.compaction.failed", "session.model.selected", "session.agent.selected",
]);
export function event(raw: unknown): HostEvent | undefined {
  const e = obj(raw), data = obj(e.data), type = str(e.type), session = str(data.sessionID) ?? (type === "form.created" ? str(obj(data.form).sessionID) : undefined), id = str(e.id);
  if (!type || !supported.has(type) || !session || !id || typeof e.created !== "number" || !Number.isFinite(e.created)) return undefined;
  const location = obj(e.location), directory = str(location.directory);
  // Preserve the host envelope's scope; it is independent of the binding's scope.
  return { id, type, session, created: e.created, durable: pick(e.durable, ["aggregateID", "seq", "version"]), data,
    ...(directory !== undefined ? { location: { directory, workspaceID: str(location.workspaceID) } } : {}) };
}
export function eventFields(e: HostEvent): Fields { return { Source: "host-event", "Host event ID": e.id, Type: e.type, Session: e.session, "Observed host time": e.created, ...e.durable }; }
export function toolCategory(name: string): Category {
  if (["read", "opencode.read", "opencode.tool.read"].includes(name)) return "File Read";
  if (["shell", "bash", "opencode.tool.shell"].includes(name)) return "Shell";
  if (["edit", "write", "apply_patch", "opencode.tool.edit", "opencode.tool.write", "opencode.tool.apply_patch"].includes(name)) return "File Modified";
  if (["skill", "opencode.tool.skill"].includes(name)) return "Skill";
  if (["question", "opencode.tool.question"].includes(name)) return "Question";
  if (["subagent", "opencode.tool.subagent"].includes(name)) return "Subagent";
  if (["websearch", "webfetch", "grep", "glob", "opencode.tool.websearch", "opencode.tool.webfetch", "opencode.tool.grep", "opencode.tool.glob"].includes(name)) return "Search";
  return "Tool";
}
/** Name matching is mechanical classification, not proof of a host tool's origin. */
export function toolClassification(name: string): Fields {
  const category = toolCategory(name);
  return { "Tool classification basis": category === "Tool" ? "unclassified tool name; origin unavailable" : "exact known-name match; origin not verified" };
}
export function toolInput(name: string, input: unknown): unknown {
  if (toolCategory(name) === "File Read") return pick(input, ["path", "filePath", "offset", "limit", "start", "end"]);
  if (toolCategory(name) === "Skill") return pick(input,["name","id"]);
  return safe(input);
}
export function omitToolBody(name: string): boolean {
  return ["File Read", "Skill"].includes(toolCategory(name)) || ["execute", "opencode.tool.execute"].includes(name);
}
export function toolOutput(name: string, value: unknown): string[] {
  // A read result is never persisted, including the generic result path.
  if (omitToolBody(name)) return [];
  const v = obj(value);
  if (typeof v.content === "string") return [v.content, ...(v.output === undefined ? [] : [textValue(v.output)])];
  if (Array.isArray(v.content)) return [...list(v.content).map(c => obj(c).type === "text" && typeof obj(c).text === "string" ? obj(c).text as string : textValue(c)), ...(v.output === undefined ? [] : [textValue(v.output)])];
  return value === undefined ? [] : [textValue(value)];
}
