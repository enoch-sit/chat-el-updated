import { jsonError } from "@/lib/custom-tools";
import { handleHubRequest } from "@/lib/app-hub/handler";
import { hubDeps } from "@/lib/app-hub/service";

export const runtime = "nodejs";

/**
 * GET /api/teacher/apps -> { mine, shared, now }: the Teacher App Hub. The
 * teacher's own apps across all subjects (share state, audience, runtime
 * switches, 7-day log counts) and the apps colleagues shared or an admin
 * assigned. Teachers only (proxy.ts and the handler); cookie session only.
 */
export async function GET(req: Request) {
  try {
    return await handleHubRequest(req, await hubDeps());
  } catch (error) {
    console.error("[teacher/apps] GET error:", error instanceof Error ? error.name : "unknown");
    return jsonError("Internal error", 500, "internal");
  }
}
