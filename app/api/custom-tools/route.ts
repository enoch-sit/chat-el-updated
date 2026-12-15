import { jsonError, resolveAppViewer } from "@/lib/custom-tools-server";
import { createApp, listApps } from "@/lib/custom-tools-service";
/**
 * GET /api/custom-tools?subject=<subject|all>
 *
 * The apps the caller may read in one subject (absent = math, as before
 * subjects existed) or in every subject whose gate is open (`all`). Who sees
 * what is decided in lib/custom-tools-policy.ts; each summary carries the
 * caller's `permissions` and `source`. The HTML is left out; the workspace
 * fetches it per app from /api/custom-tools/[id].
 */
export async function GET(req: Request) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    return await listApps(resolved.viewer, new URL(req.url).searchParams.get("subject"));
  } catch (error) {
    console.error("[custom-tools] GET error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
/**
 * POST /api/custom-tools  { subject?, title, html, sub?, group?, icon?, iconBg? }
 *
 * Create an app by uploading HTML. Admins and teachers (where the subject's
 * custom-tools topic is open); starts unshared and unassigned.
 */
export async function POST(req: Request) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const body = await req.json().catch(() => null);
    return await createApp(resolved.viewer, body);
  } catch (error) {
    console.error("[custom-tools] POST error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
