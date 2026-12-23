// The hub's 7-day log counts: the shared $match stage and the fold of the
// grouped rows. Pure, so the counts can be checked through sift.

import type { LogWindowCounts } from "@/lib/app-logs/types";

export const LOG_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** `createdAt` in [now − 7 d, now) for the given apps; served by { appId: 1, createdAt: -1 }. */
export function logWindowMatch(appIds: readonly string[], now: Date): Record<string, unknown> {
  return {
    appId: { $in: [...appIds] },
    createdAt: { $gte: new Date(now.getTime() - LOG_WINDOW_MS), $lt: now },
  };
}

export interface GroupedCount {
  _id: string;
  total: number;
  errors: number;
}

/** One entry per app id, zeros for apps without rows. */
export function foldLogWindowCounts(
  apiRows: readonly GroupedCount[],
  customRows: readonly GroupedCount[],
  appIds: readonly string[],
): Map<string, LogWindowCounts> {
  const out = new Map<string, LogWindowCounts>();
  for (const id of appIds) out.set(id, { api: 0, apiErrors: 0, custom: 0, customErrors: 0 });
  for (const r of apiRows) {
    const c = out.get(String(r._id));
    if (c) {
      c.api = r.total;
      c.apiErrors = r.errors;
    }
  }
  for (const r of customRows) {
    const c = out.get(String(r._id));
    if (c) {
      c.custom = r.total;
      c.customErrors = r.errors;
    }
  }
  return out;
}
