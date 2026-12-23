// Feature: teacher-app-hub-logs-share, Property 28: Log window counts
import assert from "node:assert/strict";
import fc from "fast-check";
import sift from "sift";
import { foldLogWindowCounts, LOG_WINDOW_MS, logWindowMatch, type GroupedCount } from "@/lib/app-logs/window-counts";
import { prop } from "../speech/harness";

const NOW = new Date(Date.UTC(2027, 0, 15, 8, 0, 0));
const APPS = ["a1", "a2", "a3", "a4"];
const arbTime = fc.oneof(
  fc.constantFrom(NOW.getTime(), NOW.getTime() - LOG_WINDOW_MS, NOW.getTime() - LOG_WINDOW_MS - 1, NOW.getTime() - 1),
  fc.integer({ min: NOW.getTime() - 2 * LOG_WINDOW_MS, max: NOW.getTime() + 3600_000 }),
);
const arbApi = fc.record({ appId: fc.constantFrom(...APPS, "other"), createdAt: arbTime.map((t) => new Date(t)), ok: fc.boolean() });
const arbCustom = fc.record({
  appId: fc.constantFrom(...APPS, "other"),
  createdAt: arbTime.map((t) => new Date(t)),
  level: fc.constantFrom("info", "warn", "error"),
});

/** The aggregation's $group stage, in memory. */
function group<T extends { appId: string }>(rows: T[], isError: (r: T) => boolean): GroupedCount[] {
  const m = new Map<string, GroupedCount>();
  for (const r of rows) {
    const g = m.get(r.appId) ?? { _id: r.appId, total: 0, errors: 0 };
    g.total++;
    if (isError(r)) g.errors++;
    m.set(r.appId, g);
  }
  return [...m.values()];
}

prop(
  "counts equal a direct count over [now - 7 d, now), zeros for apps without rows",
  fc.tuple(fc.array(arbApi, { maxLength: 30 }), fc.array(arbCustom, { maxLength: 30 }), fc.subarray(APPS, { minLength: 1 })),
  ([api, custom, ids]) => {
    const match = sift(logWindowMatch(ids, NOW) as Parameters<typeof sift>[0]);
    const counts = foldLogWindowCounts(
      group(api.filter(match), (r) => r.ok === false),
      group(custom.filter(match), (r) => r.level === "error"),
      ids,
    );
    const inWindow = (d: Date) => d.getTime() >= NOW.getTime() - LOG_WINDOW_MS && d.getTime() < NOW.getTime();
    assert.deepEqual([...counts.keys()].sort(), [...ids].sort());
    for (const id of ids) {
      const a = api.filter((r) => r.appId === id && inWindow(r.createdAt));
      const c = custom.filter((r) => r.appId === id && inWindow(r.createdAt));
      assert.deepEqual(counts.get(id), {
        api: a.length,
        apiErrors: a.filter((r) => !r.ok).length,
        custom: c.length,
        customErrors: c.filter((r) => r.level === "error").length,
      });
    }
  },
);
