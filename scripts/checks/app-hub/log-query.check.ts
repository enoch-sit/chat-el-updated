// Feature: teacher-app-hub-logs-share, Property 24: Log query validation
import assert from "node:assert/strict";
import fc from "fast-check";
import { decodeCursor, encodeCursor, LOG_DEFAULT_RANGE_MS, parseLogQuery } from "@/lib/app-logs/query";
import { ISO_DATE_TIME } from "@/lib/share-control";
import { check, prop } from "../speech/harness";
import { hexString } from "../speech/harness";

const NOW = new Date(Date.UTC(2027, 0, 15, 8, 0, 0));
const GOOD_CURSOR = encodeCursor({ t: NOW.getTime() - 1000, id: "ab".repeat(12) });

const arbParams = fc.record(
  {
    type: fc.constantFrom("all", "api", "custom", "logs", "API"),
    level: fc.constantFrom("info", "warn", "error", "debug"),
    ok: fc.constantFrom("true", "false", "yes", "1"),
    role: fc.constantFrom("student", "teacher", "admin", "parent"),
    from: fc.constantFrom("2027-01-14T08:00:00Z", "2027-01-15T07:00+08:00", "2027-01-15T08:00:00", "2027-01-16T00:00:00Z", "soon"),
    to: fc.constantFrom("2027-01-15T09:00:00.000Z", "2027-01-15T06:00:00Z", "2027-01-15 09:00", "2027-01-14T08:00:00Z"),
    cursor: fc.oneof(fc.constant(GOOD_CURSOR), fc.constant(GOOD_CURSOR.slice(0, -3)), fc.constantFrom("@@", "bm90LWEtY3Vyc29y")),
    limit: fc.constantFrom("1", "50", "100", "0", "101", "5.5", "-1", "ten"),
    other: fc.string({ maxLength: 4 }),
  },
  { requiredKeys: [] },
);

const iso = (s: string) => (ISO_DATE_TIME.test(s) ? Date.parse(s) : NaN);

prop("parseLogQuery accepts iff every present parameter is allowed and from < to", arbParams, (p) => {
  const params = new URLSearchParams(p as Record<string, string>);
  const r = parseLogQuery(params, NOW);
  const fromT = p.from !== undefined ? iso(p.from) : NOW.getTime() - LOG_DEFAULT_RANGE_MS;
  const toT = p.to !== undefined ? iso(p.to) : null;
  const valid =
    (p.type === undefined || ["all", "api", "custom"].includes(p.type)) &&
    (p.level === undefined || ["info", "warn", "error"].includes(p.level)) &&
    (p.ok === undefined || ["true", "false"].includes(p.ok)) &&
    (p.role === undefined || ["student", "teacher", "admin"].includes(p.role)) &&
    (p.limit === undefined || ["1", "50", "100"].includes(p.limit)) &&
    Number.isFinite(fromT) &&
    (toT === null || (Number.isFinite(toT) && fromT < toT)) &&
    (p.cursor === undefined || p.cursor === GOOD_CURSOR);
  assert.equal(r.ok, valid, JSON.stringify(p));
});

prop(
  "cursors round-trip",
  fc.record({ t: fc.integer({ min: 0, max: 4_102_444_800_000 }), id: hexString(24, 24) }),
  (c) => {
    assert.deepEqual(decodeCursor(encodeCursor(c)), { t: c.t, id: c.id });
  },
);

check("defaults: type all, limit 50, from = now - 7 days, no to", () => {
  const r = parseLogQuery(new URLSearchParams(), NOW);
  assert.ok(r.ok);
  assert.equal(r.value.type, "all");
  assert.equal(r.value.limit, 50);
  assert.equal(r.value.from.getTime(), NOW.getTime() - 7 * 24 * 3600_000);
  assert.equal(r.value.to, null);
  assert.equal(r.value.cursor, null);
});
