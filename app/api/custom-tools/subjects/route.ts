import { jsonError, resolveAppViewer } from "@/lib/custom-tools-server";
import { listSubjects } from "@/lib/custom-tools-service";
/**
 * GET /api/custom-tools/subjects
 *
 * Which subjects the caller may view and create apps in, so a client (browser,
 * MCP, CLI) needs no rules of its own.
 */
export async function GET() {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    return await listSubjects(resolved.viewer);
  } catch (error) {
    console.error("[custom-tools/subjects] GET error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
