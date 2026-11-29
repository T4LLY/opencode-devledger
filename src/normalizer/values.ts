import type { Fields } from "../schema/record.js";
export const obj = (v: unknown): Fields => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Fields : {};
export const str = (v: unknown): string | undefined => typeof v === "string" ? v : undefined;
export const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
export function pick(v: unknown, names: readonly string[]): Fields {
  const source = obj(v); return Object.fromEntries(names.filter(n => source[n] !== undefined).map(n => [n, source[n]]));
}
/** Extract display text only; no form IDs, arbitrary metadata or credential fields. */
export function questionTexts(form: Fields): string[] {
  const seen = new Set<object>();
  function fields(value: unknown): string[] {
    if (typeof value === "string") return [value];
    if (value === null || typeof value !== "object" || seen.has(value)) return [];
    seen.add(value);
    if (Array.isArray(value)) return value.flatMap(fields);
    const v = obj(value);
    return ["title", "label", "header", "question", "text", "description", "placeholder", "options", "fields"].flatMap(k => fields(v[k]));
  }
  return fields(form);
}
export function answerTexts(answer: unknown): string[] {
  const seen = new Set<object>();
  function values(value: unknown): string[] {
    if (typeof value === "string") return [value];
    if (typeof value === "boolean" || typeof value === "number") return [String(value)];
    if (value === null || typeof value !== "object" || seen.has(value)) return [];
    seen.add(value);
    if (Array.isArray(value)) return value.flatMap(values);
    return Object.entries(obj(value)).filter(([k]) => !/^(env|environment|headers|authorization|reasoning|system|native|metadata)$/i.test(k)).flatMap(([,v]) => values(v));
  }
  return values(answer);
}
