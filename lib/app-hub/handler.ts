// GET /api/teacher/apps minus the wiring. Pure and deps-injected.
//
// Order: Bearer -> 401; session -> 401; viewer (DB-fresh) -> its 401 / 403;
// role is not teacher -> 403; then the hub lists at one server time.

import { jsonError } from "@/lib/custom-tools";
import type { AppViewer } from "@/lib/custom-tools-policy";
import type { SessionPayload } from "@/lib/session";
import type { HubResponse } from "@/lib/app-hub/types";

export interface HubDeps {
  session(): Promise<SessionPayload | null>;
  resolveViewer(): Promise<{ ok: true; viewer: AppViewer } | { ok: false; response: Response }>;
  listHubApps(viewer: AppViewer, now: Date): Promise<HubResponse>;
  now(): number;
}

export async function handleHubRequest(req: Request, deps: HubDeps): Promise<Response> {
  const auth = req.headers.get("authorization");
  if (auth && /^bearer\s/i.test(auth.trim())) return jsonError("未登錄", 401, "unauthorized");
  const session = await deps.session();
  if (!session) return jsonError("未登錄", 401, "unauthorized");
  const resolved = await deps.resolveViewer();
  if (!resolved.ok) return resolved.response;
  if (resolved.viewer.role !== "teacher") return jsonError("僅老師可使用", 403, "forbidden");
  const body = await deps.listHubApps(resolved.viewer, new Date(deps.now()));
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
