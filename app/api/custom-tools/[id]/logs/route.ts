import { jsonError } from "@/lib/custom-tools";
import { handleLogIngest } from "@/lib/app-logs/ingest-handler";
import { handleLogRead } from "@/lib/app-logs/read-handler";
import { logIngestDeps, logReadDeps } from "@/lib/app-logs/service";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/**
 * POST /api/custom-tools/[id]/logs { level, event, data? }: one window.ChatElLog
 * event from the Workspace bridge. Cookie session only, JSON only, 60 per
 * minute per account, 8 KB body. 201 means the event is stored.
 */
export async function POST(req: Request, { params }: Context) {
  try {
    return await handleLogIngest(req, (await params).id, await logIngestDeps());
  } catch (error) {
    // Name only: a message could carry request data.
    console.error("[custom-tools/logs] POST error:", error instanceof Error ? error.name : "unknown");
    return jsonError("Internal error", 500, "internal");
  }
}

/**
 * GET /api/custom-tools/[id]/logs?type&level&ok&role&from&to&cursor&limit: the
 * app's API and custom log, newest first. Needs edit permission (the owner or
 * an admin); an unreadable app is 404.
 */
export async function GET(req: Request, { params }: Context) {
  try {
    return await handleLogRead(req, (await params).id, await logReadDeps());
  } catch (error) {
    console.error("[custom-tools/logs] GET error:", error instanceof Error ? error.name : "unknown");
    return jsonError("Internal error", 500, "internal");
  }
}
