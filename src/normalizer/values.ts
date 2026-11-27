import type { Fields } from "../schema/record.js";
export const obj = (v: unknown): Fields => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Fields : {};
export const str = (v: unknown): string | undefined => typeof v === "string" ? v : undefined;
export const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
export function pick(v: unknown, names: readonly string[]): Fields {
  const source = obj(v); return Object.fromEntries(names.filter(n => source[n] !== undefined).map(n => [n, source[n]]));
}
export function fileRef(value: unknown): Fields {
  const v = obj(value), uri = str(v.uri) ?? str(obj(v.source).uri);
  return { ...pick(v, ["name", "mime", "description", "bytes", "width", "height"]), ...(uri && !uri.startsWith("data:") ? { uri } : {}) };
}
// Only structured binary/transport fields are excluded; free text is never redacted.
export function safe(value: unknown, seen = new Set<object>()): unknown {
  if (typeof value === "string" || value === null || typeof value === "boolean" || typeof value === "number" || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object") return undefined;
  if (seen.has(value)) return "[cyclic reference unavailable]";
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return { binaryBytes: value.byteLength };
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map(v => safe(v, seen));
    if (value instanceof Error) return { ...safe(Object.fromEntries(Object.entries(value)), seen) as Fields, message: value.message, name: value.name };
    const v = obj(value);
    if (v.type === "file" || v.type === "image" || (typeof v.mime === "string" && (typeof v.data === "string" || typeof v.uri === "string"))) return fileRef(v);
    return Object.fromEntries(Object.entries(v).filter(([k]) => !/^(env|environment|headers|authorization|reasoning|system|native)$/i.test(k)).map(([k,x]) => [k, safe(x, seen)]));
  } finally { seen.delete(value); }
}
export function textValue(value: unknown): string { return typeof value === "string" ? value : JSON.stringify(safe(value)) ?? "[unavailable]"; }
