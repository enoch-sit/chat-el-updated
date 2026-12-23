// Feature: teacher-app-hub-logs-share, Property 19: Custom log payload validation
import assert from "node:assert/strict";
import { CUSTOM_LOG_LIMITS, EVENT_PATTERN, FORBIDDEN_KEYS, validateCustomLog } from "@/lib/app-logs/custom-log-validate";
import { check, prop } from "../speech/harness";
import { arbPayload } from "./custom-log-gen";

/** An independent, recursive reference for the shape rules. */
function shapeOk(v: unknown, depth: number, keys: { n: number }): boolean {
  if (v === null || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "string") return v.length <= 1000;
  if (typeof v !== "object") return false;
  if (depth > 5) return false;
  if (Array.isArray(v)) {
    if (v.length > 100) return false;
    for (let i = 0; i < v.length; i++) {
      if (!(i in v) || v[i] === undefined || !shapeOk(v[i], depth + 1, keys)) return false;
    }
    return true;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return false;
  const ks = Object.keys(v);
  keys.n += ks.length;
  if (keys.n > 100) return false;
  for (const k of ks) {
    if (FORBIDDEN_KEYS.has(k) || k.startsWith("$") || k.includes(".") || k.includes("\u0000") || k.length > 64) return false;
    const child = (v as Record<string, unknown>)[k];
    if (child === undefined || !shapeOk(child, depth + 1, keys)) return false;
  }
  return true;
}

function reference(p: unknown): "ok" | "validation" | "too_large" {
  if (!p || typeof p !== "object" || Array.isArray(p)) return "validation";
  const r = p as Record<string, unknown>;
  if (!["info", "warn", "error"].includes(r.level as string)) return "validation";
  if (typeof r.event !== "string" || !EVENT_PATTERN.test(r.event)) return "validation";
  if (r.data !== undefined && !shapeOk(r.data, 1, { n: 0 })) return "validation";
  const bytes = new TextEncoder().encode(JSON.stringify(r.data === undefined ? null : r.data)).length;
  return bytes > CUSTOM_LOG_LIMITS.dataMaxBytes ? "too_large" : "ok";
}

prop(
  "validateCustomLog accepts iff every rule holds; too_large only for the size rule",
  arbPayload,
  (p) => {
    const r = validateCustomLog(p);
    const expected = reference(p);
    assert.equal(r.ok ? "ok" : r.code, expected, JSON.stringify(p, (_k, v) => (typeof v === "function" ? "<fn>" : v)));
  },
  { numRuns: 1000 },
);

const ok = (data: unknown) => validateCustomLog({ level: "info", event: "e", data });
const nest = (depth: number): unknown => (depth === 1 ? { a: 1 } : { a: nest(depth - 1) });

check("limits: at the limit accepted, one over rejected", () => {
  assert.ok(ok(nest(5)).ok, "depth 5");
  assert.equal((ok(nest(6)) as { code: string }).code, "validation", "depth 6");
  const keys = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i]));
  assert.ok(ok(keys(100)).ok, "100 keys");
  assert.equal((ok(keys(101)) as { code: string }).code, "validation");
  assert.ok(ok(Array.from({ length: 100 }, () => 1)).ok, "100 items");
  assert.equal((ok(Array.from({ length: 101 }, () => 1)) as { code: string }).code, "validation");
  assert.ok(ok("s".repeat(1000)).ok);
  assert.equal((ok("s".repeat(1001)) as { code: string }).code, "validation");
  assert.ok(ok({ ["k".repeat(64)]: 1 }).ok);
  assert.equal((ok({ ["k".repeat(65)]: 1 }) as { code: string }).code, "validation");
  // 4 strings of 1000 + one of 80: 4 * 1002 + 82 + 4 commas + 2 brackets = 4096 bytes.
  const at = ["a".repeat(1000), "a".repeat(1000), "a".repeat(1000), "a".repeat(1000), "a".repeat(80)];
  assert.equal(new TextEncoder().encode(JSON.stringify(at)).length, 4096);
  assert.ok(ok(at).ok, "4096 bytes");
  const over = [...at.slice(0, 4), "a".repeat(81)];
  assert.equal((ok(over) as { code: string }).code, "too_large", "4097 bytes");
  assert.ok(validateCustomLog({ level: "warn", event: "x".repeat(64) }).ok);
  assert.ok(!validateCustomLog({ level: "warn", event: "x".repeat(65) }).ok);
});

check("unsafe keys and non-JSON values are rejected", () => {
  const parsed = JSON.parse('{"__proto__": {"polluted": true}}');
  assert.equal((ok(parsed) as { code: string }).code, "validation");
  for (const k of ["constructor", "prototype", "$gt", "a.b", "x\u0000"]) {
    assert.equal((ok({ [k]: 1 }) as { code: string }).code, "validation", k);
  }
  for (const v of [Number.NaN, Number.POSITIVE_INFINITY, () => 1, new Date(), new Map(), [undefined], { a: undefined }]) {
    assert.equal(ok(v).ok, false);
  }
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.equal(ok(cyclic).ok, false, "cycle");
  assert.equal(validateCustomLog({ level: "trace", event: "e" }).ok, false);
});

check("omitted data is stored as null", () => {
  const r = validateCustomLog({ level: "error", event: "boom" });
  assert.ok(r.ok);
  assert.equal(r.value.data, null);
});
