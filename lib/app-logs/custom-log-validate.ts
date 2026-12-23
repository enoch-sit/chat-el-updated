// Validation of one window.ChatElLog event ({ level, event, data }). Pure and
// client-safe: the Workspace bridge and the ingest route run this same module,
// so both apply identical rules.
//
// Shape rules come first (types, depth, key count, array and string lengths,
// unsafe keys) and give `validation`; the 4 KB size rule comes last and gives
// `too_large`. The accepted `data` is a fresh copy built during the walk, equal
// to what a JSON round trip gives.

import { LOG_LEVELS, type LogLevel } from "@/lib/app-logs/types";

export { LOG_LEVELS };

export const EVENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;

export const CUSTOM_LOG_LIMITS = {
  dataMaxBytes: 4096,
  maxDepth: 5,
  maxTotalKeys: 100,
  maxArrayLength: 100,
  maxStringLength: 1000,
  maxKeyLength: 64,
  bodyMaxBytes: 8192,
  /** Log requests per account per window, counted apart from speech. */
  ratePerWindow: 60,
  rateWindowMs: 60_000,
} as const;

export const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface ValidCustomLog {
  level: LogLevel;
  event: string;
  data: JsonValue;
}

export type CustomLogValidation =
  | { ok: true; value: ValidCustomLog }
  | { ok: false; code: "validation" | "too_large"; reason: string };

function isPlain(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function badKey(key: string): boolean {
  return (
    FORBIDDEN_KEYS.has(key) ||
    key.startsWith("$") ||
    key.includes(".") ||
    key.includes("\u0000") ||
    key.length > CUSTOM_LOG_LIMITS.maxKeyLength
  );
}

type Walk = { ok: true; value: JsonValue } | { ok: false; reason: string; tooLarge?: true };

/** Iterative walk with an explicit stack; containers count as depth 1 at the top. */
function copyData(input: unknown): Walk {
  const L = CUSTOM_LOG_LIMITS;
  // No visited set is needed: the depth limit also stops cycles (a cycle is
  // always "too deep"), and a value shared by two parents is copied twice.
  let totalKeys = 0;
  // Every JSON value takes at least one byte plus a separator, so more values
  // than dataMaxBytes can only be too large. This bounds the work for values
  // that share children (possible through structured clone).
  let nodes = 0;

  type Frame = { source: unknown; depth: number; assign: (v: JsonValue) => void };
  let root: JsonValue = null;
  const stack: Frame[] = [{ source: input, depth: 1, assign: (v) => (root = v) }];

  while (stack.length > 0) {
    const { source, depth, assign } = stack.pop()!;
    if (++nodes > L.dataMaxBytes) return { ok: false, reason: "data over 4 KB", tooLarge: true };
    if (source === null) {
      assign(null);
      continue;
    }
    switch (typeof source) {
      case "boolean":
        assign(source);
        continue;
      case "number":
        if (!Number.isFinite(source)) return { ok: false, reason: "non-finite number" };
        // -0 becomes 0, as in a JSON round trip.
        assign(source === 0 ? 0 : source);
        continue;
      case "string":
        if (source.length > L.maxStringLength) return { ok: false, reason: "string too long" };
        assign(source);
        continue;
      case "object":
        break;
      default:
        return { ok: false, reason: `unsupported ${typeof source}` };
    }
    const obj = source as object;
    if (depth > L.maxDepth) return { ok: false, reason: "too deep" };
    if (Array.isArray(obj)) {
      if (obj.length > L.maxArrayLength) return { ok: false, reason: "array too long" };
      const out: JsonValue[] = new Array(obj.length).fill(null);
      assign(out);
      for (let i = obj.length - 1; i >= 0; i--) {
        // Holes and undefined entries are not JSON values.
        if (!(i in obj)) return { ok: false, reason: "sparse array" };
        const index = i;
        stack.push({ source: obj[i], depth: depth + 1, assign: (v) => (out[index] = v) });
      }
      continue;
    }
    if (!isPlain(obj)) return { ok: false, reason: "not a plain object" };
    const keys = Object.keys(obj);
    totalKeys += keys.length;
    if (totalKeys > L.maxTotalKeys) return { ok: false, reason: "too many keys" };
    for (const key of keys) {
      if (badKey(key)) return { ok: false, reason: "unsafe key" };
    }
    // Placeholders keep the key order; children fill them in. Unsafe keys
    // (__proto__ and friends) were rejected above.
    const out: { [key: string]: JsonValue } = {};
    for (const key of keys) out[key] = null;
    assign(out);
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i]!;
      const value = (obj as Record<string, unknown>)[key];
      if (value === undefined) return { ok: false, reason: "undefined value" };
      stack.push({ source: value, depth: depth + 1, assign: (v) => (out[key] = v) });
    }
  }
  return { ok: true, value: root };
}

export function validateCustomLog(input: unknown): CustomLogValidation {
  const bad = (reason: string): CustomLogValidation => ({ ok: false, code: "validation", reason });
  if (typeof input !== "object" || input === null || Array.isArray(input) || !isPlain(input)) return bad("not an object");
  const i = input as Record<string, unknown>;
  if (typeof i.level !== "string" || !(LOG_LEVELS as readonly string[]).includes(i.level)) return bad("level");
  if (typeof i.event !== "string" || !EVENT_PATTERN.test(i.event)) return bad("event");
  let data: JsonValue = null;
  if (i.data !== undefined) {
    const walked = copyData(i.data);
    if (!walked.ok) return walked.tooLarge ? { ok: false, code: "too_large", reason: walked.reason } : bad(walked.reason);
    data = walked.value;
  }
  const bytes = new TextEncoder().encode(JSON.stringify(data)).length;
  if (bytes > CUSTOM_LOG_LIMITS.dataMaxBytes) return { ok: false, code: "too_large", reason: "data over 4 KB" };
  return { ok: true, value: { level: i.level as LogLevel, event: i.event, data } };
}
