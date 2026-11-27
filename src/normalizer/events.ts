import type { ExecutionObservation } from "@t4lly/opencode-version-adapter";
import type { Fields } from "../schema/record.js";
import { obj, str, pick, list } from "./values.js";
export interface HostEvent { id: string; type: string; session: string; created: number; durable: Fields; data: Fields; location?: { directory: string; workspaceID?: string } }
const supported = new Set([
  "session.created", "session.forked", "session.moved", "session.inbox.enqueued", "session.inbox.delivered", "session.inbox.cancelled", "session.inbox.delivery.changed",
  "session.execution.started", "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted",
  "session.usage.updated", "session.step.started", "session.step.ended", "session.step.failed", "session.text.delta", "session.text.ended",
  "session.tool.input.started", "session.tool.progress", "form.created", "form.replied", "form.cancelled", "session.tool.called", "session.tool.success",
]);
export function event(raw: unknown): HostEvent | undefined {
  const e = obj(raw), data = obj(e.data), type = str(e.type), session = str(data.sessionID) ?? (type === "form.created" ? str(obj(data.form).sessionID) : undefined), id = str(e.id);
  if (!type || !supported.has(type) || !session || !id || typeof e.created !== "number" || !Number.isFinite(e.created)) return undefined;
  if (type === "session.tool.input.started" && !conversationTool(str(data.name) ?? "")) return undefined;
  const location = obj(e.location), directory = str(location.directory);
  // Preserve the host envelope's scope; it is independent of the binding's scope.
  return { id, type, session, created: e.created, durable: pick(e.durable, ["aggregateID", "seq", "version"]), data,
    ...(directory !== undefined ? { location: { directory, workspaceID: str(location.workspaceID) } } : {}) };
}
export function eventFields(e: HostEvent): Fields { return { Source: "host-event", "Host event ID": e.id, Type: e.type, Session: e.session, "Observed host time": e.created, ...e.durable }; }
/** Only tools that carry conversation are relevant to this recorder. */
export function conversationTool(name: string): "Subagent" | "Question" | undefined {
  if (["subagent", "opencode.tool.subagent"].includes(name)) return "Subagent";
  if (["question", "opencode.tool.question"].includes(name)) return "Question";
  return undefined;
}
export function conversationObservation(o: ExecutionObservation): boolean {
  return o.kind === "prompt" || ("tool" in o && conversationTool(o.tool) !== undefined);
}
/** Do not serialize arbitrary structured tool outputs or binary payloads. */
export function responseTexts(content: unknown): string[] {
  if (typeof content === "string") return [content];
  return list(content).flatMap(value => {
    const block=obj(value);
    return block.type === "text" && typeof block.text === "string" ? [block.text] : [];
  });
}
