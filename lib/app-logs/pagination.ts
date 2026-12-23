// Filters and page merging for the log read API. Pure: record ids go through
// `toId`, so the server passes ObjectIds and the checks pass hex strings
// (24 lowercase hex characters sort the same way as ObjectIds).
//
// Order: createdAt descending, then record id descending.

import { encodeCursor, type LogCursor, type LogQuery } from "@/lib/app-logs/query";
import type { LogItem } from "@/lib/app-logs/types";

type Filter = Record<string, unknown>;
export type ToId = (hex: string) => unknown;

export const LOG_SORT = { createdAt: -1, _id: -1 } as const;

/** Rows strictly after the cursor in LOG_SORT order. */
export function cursorFilter(c: LogCursor | null, toId: ToId = (s) => s): Filter {
  if (!c) return {};
  const at = new Date(c.t);
  return { $or: [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: toId(c.id) } }] };
}

function common(appId: string, q: LogQuery, toId: ToId): Filter[] {
  const parts: Filter[] = [
    { appId },
    { createdAt: q.to ? { $gte: q.from, $lt: q.to } : { $gte: q.from } },
  ];
  if (q.role) parts.push({ role: q.role });
  if (q.cursor) parts.push(cursorFilter(q.cursor, toId));
  return parts;
}

/**
 * One filter per collection, or null when the query excludes it: `type`
 * picks the collection; `level` applies to custom rows only and `ok` to API
 * rows only, so setting either excludes the other collection.
 */
export function logFilters(
  appId: string,
  q: LogQuery,
  toId: ToId = (s) => s,
): { api: Filter | null; custom: Filter | null } {
  const wantApi = q.type !== "custom" && q.level === null;
  const wantCustom = q.type !== "api" && q.ok === null;
  return {
    api: wantApi ? { $and: [...common(appId, q, toId), ...(q.ok !== null ? [{ ok: q.ok }] : [])] } : null,
    custom: wantCustom ? { $and: [...common(appId, q, toId), ...(q.level !== null ? [{ level: q.level }] : [])] } : null,
  };
}

/** Descending by (createdAt, id). */
export function compareLogItems(a: LogItem, b: LogItem): number {
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  if (ta !== tb) return tb - ta;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Each list holds up to `limit + 1` rows after the cursor, so the first
 * `limit` of the merge are exactly the next page, and more rows exist when
 * the lists hold more than `limit` together.
 */
export function mergeLogPages(
  api: readonly LogItem[],
  custom: readonly LogItem[],
  limit: number,
): { items: LogItem[]; nextCursor: string | null } {
  const merged = [...api, ...custom].sort(compareLogItems);
  const items = merged.slice(0, limit);
  const last = items[items.length - 1];
  const nextCursor = merged.length > limit && last ? encodeCursor({ t: Date.parse(last.createdAt), id: last.id }) : null;
  return { items, nextCursor };
}
