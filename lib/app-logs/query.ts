// Query parameters of GET /api/custom-tools/[id]/logs, shared by the log
// viewer (to build the URL) and the read handler (to parse it). Pure and
// client-safe.

import { ISO_DATE_TIME } from "@/lib/share-control";
import { LOG_LEVELS, type LogLevel } from "@/lib/app-logs/types";

export const LOG_TYPES = ["all", "api", "custom"] as const;
export type LogType = (typeof LOG_TYPES)[number];
export const LOG_ROLES = ["student", "teacher", "admin"] as const;
export type LogRole = (typeof LOG_ROLES)[number];

export const LOG_PAGE_DEFAULT = 50;
export const LOG_PAGE_MAX = 100;
export const LOG_DEFAULT_RANGE_MS = 7 * 24 * 60 * 60 * 1000;

/** createdAt (ms) and record id (24 hex) of the last item of a page. */
export interface LogCursor {
  t: number;
  id: string;
}

export interface LogQuery {
  type: LogType;
  /** Custom records only. */
  level: LogLevel | null;
  /** API records only. */
  ok: boolean | null;
  role: LogRole | null;
  /** Inclusive; default 7 days before the server time. */
  from: Date;
  /** Exclusive; null = no upper bound. */
  to: Date | null;
  cursor: LogCursor | null;
  limit: number;
}

const HEX_ID = /^[0-9a-f]{24}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;

function toBase64Url(s: string): string {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): string | null {
  if (!B64URL.test(s)) return null;
  try {
    const padded = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
    return atob(padded);
  } catch {
    return null;
  }
}

export function encodeCursor(c: LogCursor): string {
  return toBase64Url(`${c.t}.${c.id}`);
}

export function decodeCursor(s: string): LogCursor | null {
  const raw = fromBase64Url(s);
  if (raw === null) return null;
  const dot = raw.indexOf(".");
  if (dot < 1) return null;
  const t = raw.slice(0, dot);
  const id = raw.slice(dot + 1);
  if (!/^\d{1,16}$/.test(t) || !HEX_ID.test(id)) return null;
  const n = Number(t);
  if (!Number.isSafeInteger(n)) return null;
  // Only the canonical encoding round-trips.
  if (encodeCursor({ t: n, id }) !== s) return null;
  return { t: n, id };
}

function parseIso(value: string): Date | null {
  if (!ISO_DATE_TIME.test(value)) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t) : null;
}

/**
 * Validates every present parameter (an empty value counts as absent);
 * unknown parameters are ignored.
 */
export function parseLogQuery(params: URLSearchParams, now: Date): { ok: true; value: LogQuery } | { ok: false } {
  const get = (k: string) => {
    const v = params.get(k);
    return v === null || v === "" ? null : v;
  };
  const fail = { ok: false as const };

  const typeRaw = get("type");
  if (typeRaw !== null && !(LOG_TYPES as readonly string[]).includes(typeRaw)) return fail;
  const levelRaw = get("level");
  if (levelRaw !== null && !(LOG_LEVELS as readonly string[]).includes(levelRaw)) return fail;
  const okRaw = get("ok");
  if (okRaw !== null && okRaw !== "true" && okRaw !== "false") return fail;
  const roleRaw = get("role");
  if (roleRaw !== null && !(LOG_ROLES as readonly string[]).includes(roleRaw)) return fail;

  let limit = LOG_PAGE_DEFAULT;
  const limitRaw = get("limit");
  if (limitRaw !== null) {
    if (!/^\d{1,3}$/.test(limitRaw)) return fail;
    limit = Number(limitRaw);
    if (limit < 1 || limit > LOG_PAGE_MAX) return fail;
  }

  let from = new Date(now.getTime() - LOG_DEFAULT_RANGE_MS);
  const fromRaw = get("from");
  if (fromRaw !== null) {
    const d = parseIso(fromRaw);
    if (!d) return fail;
    from = d;
  }
  let to: Date | null = null;
  const toRaw = get("to");
  if (toRaw !== null) {
    const d = parseIso(toRaw);
    if (!d) return fail;
    to = d;
  }
  if (to !== null && from.getTime() >= to.getTime()) return fail;

  let cursor: LogCursor | null = null;
  const cursorRaw = get("cursor");
  if (cursorRaw !== null) {
    cursor = decodeCursor(cursorRaw);
    if (!cursor) return fail;
  }

  return {
    ok: true,
    value: {
      type: (typeRaw as LogType | null) ?? "all",
      level: levelRaw as LogLevel | null,
      ok: okRaw === null ? null : okRaw === "true",
      role: roleRaw as LogRole | null,
      from,
      to,
      cursor,
      limit,
    },
  };
}

/** The URL query for a LogQuery-like object; null and default values are left out. */
export function buildLogQueryString(q: {
  type?: LogType;
  level?: LogLevel | null;
  ok?: boolean | null;
  role?: LogRole | null;
  from?: Date | null;
  to?: Date | null;
  cursor?: string | null;
  limit?: number;
}): string {
  const p = new URLSearchParams();
  if (q.type && q.type !== "all") p.set("type", q.type);
  if (q.level) p.set("level", q.level);
  if (q.ok !== undefined && q.ok !== null) p.set("ok", String(q.ok));
  if (q.role) p.set("role", q.role);
  if (q.from) p.set("from", q.from.toISOString());
  if (q.to) p.set("to", q.to.toISOString());
  if (q.cursor) p.set("cursor", q.cursor);
  if (q.limit !== undefined && q.limit !== LOG_PAGE_DEFAULT) p.set("limit", String(q.limit));
  return p.toString();
}
