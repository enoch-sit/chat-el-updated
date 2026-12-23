// Feature: teacher-app-hub-logs-share, Property 23: Log pagination returns every matching record once, in order
import assert from "node:assert/strict";
import fc from "fast-check";
import { handleLogRead } from "@/lib/app-logs/read-handler";
import { buildLogQueryString } from "@/lib/app-logs/query";
import type { LogItem, LogPageResponse } from "@/lib/app-logs/types";
import { propAsync } from "../speech/harness";
import { USERS, viewerOf, type AppDoc } from "./fakes";
import { arbApiRow, arbCustomRow, makeReadDeps, makeStore, READ_APP } from "./read-fakes";

const T = Date.UTC(2027, 0, 15, 8, 0, 0);
const DOC: AppDoc = { _id: READ_APP, userId: USERS.T1!.id, subject: "science", title: "Quiz" };
const ADMIN = viewerOf(USERS.AD!);

const arbQuery = fc.record({
  type: fc.constantFrom<"all" | "api" | "custom">("all", "api", "custom"),
  level: fc.option(fc.constantFrom<"info" | "warn" | "error">("info", "warn", "error"), { nil: null }),
  ok: fc.option(fc.boolean(), { nil: null }),
  role: fc.option(fc.constantFrom<"student" | "teacher" | "admin">("student", "teacher", "admin"), { nil: null }),
  from: fc.option(fc.integer({ min: -6, max: -2 }).map((k) => new Date(T + k * 60_000)), { nil: null }),
  to: fc.option(fc.integer({ min: -1, max: 1 }).map((k) => new Date(T + k * 60_000)), { nil: null }),
  limit: fc.integer({ min: 1, max: 7 }),
});

function matches(item: LogItem, q: { type: string; level: string | null; ok: boolean | null; role: string | null; from: Date | null; to: Date | null }): boolean {
  if (q.type === "api" && item.type !== "api") return false;
  if (q.type === "custom" && item.type !== "custom") return false;
  if (q.level !== null && (item.type !== "custom" || item.level !== q.level)) return false;
  if (q.ok !== null && (item.type !== "api" || item.ok !== q.ok)) return false;
  if (q.role !== null && item.role !== q.role) return false;
  const t = Date.parse(item.createdAt);
  const from = q.from ? q.from.getTime() : T + 3600_000 - 7 * 24 * 3600_000;
  if (t < from) return false;
  if (q.to && t >= q.to.getTime()) return false;
  return true;
}

const order = (a: LogItem, b: LogItem) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

propAsync(
  "following nextCursor returns every matching record exactly once, newest first",
  fc.tuple(fc.array(arbApiRow, { maxLength: 15 }), fc.array(arbCustomRow, { maxLength: 15 }), arbQuery),
  async ([api, custom, q]) => {
    const store = makeStore(api, custom);
    const deps = makeReadDeps({ viewer: ADMIN, doc: DOC, store });
    const expected = [...api, ...custom].filter((i) => matches(i, q)).sort(order).map((i) => `${i.type}:${i.id}`);
    const got: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 100; page++) {
      const qs = buildLogQueryString({ ...q, cursor });
      const res = await handleLogRead(new Request(`http://localhost/api/custom-tools/${READ_APP}/logs?${qs}`), READ_APP, deps);
      assert.equal(res.status, 200, await res.clone().text());
      const body = (await res.json()) as LogPageResponse;
      assert.ok(body.items.length <= q.limit);
      for (const it of body.items) {
        assert.ok(it.type === "api" || it.type === "custom");
        got.push(`${it.type}:${it.id}`);
      }
      cursor = body.nextCursor;
      if (!cursor) break;
    }
    assert.deepEqual(got, expected);
  },
  { numRuns: 300 },
);
