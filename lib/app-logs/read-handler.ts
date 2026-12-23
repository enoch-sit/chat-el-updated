// GET /api/custom-tools/[id]/logs minus the wiring. Pure and deps-injected.
//
// Order: Bearer -> 401; session -> 401; viewer; query -> 400; read permission
// -> 404 (unreadable and missing are one 404); edit permission -> 403 with no
// log data; query both collections; redact; 200.

import { jsonError, type ApiErrorCode } from "@/lib/custom-tools";
import type { AppViewer } from "@/lib/custom-tools-policy";
import type { SessionPayload } from "@/lib/session";
import type { SubjectValue } from "@/lib/subjects";
import { logFilters, mergeLogPages, type ToId } from "@/lib/app-logs/pagination";
import { parseLogQuery } from "@/lib/app-logs/query";
import type { ApiLogItem, CustomLogItem, LogItem, LogPageResponse } from "@/lib/app-logs/types";

type Filter = Record<string, unknown>;

export interface LogReadDeps {
  /** Cookie session only. */
  session(): Promise<SessionPayload | null>;
  resolveViewer(): Promise<{ ok: true; viewer: AppViewer } | { ok: false; response: Response }>;
  loadApp(
    viewer: AppViewer,
    id: string,
  ): Promise<
    | { ok: true; app: { id: string; title: string; subject: SubjectValue }; canEdit: boolean; ownerSchoolId: string | null }
    | { ok: false; response: Response }
  >;
  /** Sorted by LOG_SORT, at most `limit` rows. */
  findApi(filter: Filter, limit: number): Promise<ApiLogItem[]>;
  findCustom(filter: Filter, limit: number): Promise<CustomLogItem[]>;
  now(): number;
  /** Record id conversion for the cursor filter (ObjectId on the server). */
  toId?: ToId;
}

function err(message: string, status: number, code: ApiErrorCode): Response {
  const res = jsonError(message, status, code);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/**
 * Non-admin viewers see a display name only for actors at the owner's
 * school; others show their role only.
 */
export function redactActors<T extends LogItem>(items: readonly T[], viewer: Pick<AppViewer, "role">, ownerSchoolId: string | null): T[] {
  if (viewer.role === "admin") return [...items];
  return items.map((it) => (it.schoolId === ownerSchoolId ? it : { ...it, displayName: null }));
}

export async function handleLogRead(req: Request, id: string, deps: LogReadDeps): Promise<Response> {
  const auth = req.headers.get("authorization");
  if (auth && /^bearer\s/i.test(auth.trim())) return err("未登錄", 401, "unauthorized");
  const session = await deps.session();
  if (!session) return err("未登錄", 401, "unauthorized");
  const resolved = await deps.resolveViewer();
  if (!resolved.ok) return resolved.response;
  const viewer = resolved.viewer;
  const now = new Date(deps.now());
  const parsed = parseLogQuery(new URL(req.url).searchParams, now);
  if (!parsed.ok) return err("查詢參數無效", 400, "validation");
  const q = parsed.value;
  const loaded = await deps.loadApp(viewer, id);
  if (!loaded.ok) return loaded.response;
  if (!loaded.canEdit) return err("無權查看此應用的記錄", 403, "forbidden");

  const filters = logFilters(loaded.app.id, q, deps.toId);
  const [api, custom] = await Promise.all([
    filters.api ? deps.findApi(filters.api, q.limit + 1) : Promise.resolve([]),
    filters.custom ? deps.findCustom(filters.custom, q.limit + 1) : Promise.resolve([]),
  ]);
  const page = mergeLogPages(api, custom, q.limit);
  const body: LogPageResponse = {
    app: loaded.app,
    items: redactActors(page.items, viewer, loaded.ownerSchoolId),
    nextCursor: page.nextCursor,
  };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
