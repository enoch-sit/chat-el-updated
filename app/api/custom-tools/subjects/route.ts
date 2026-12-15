import { jsonError, resolveAppViewer } from "@/lib/custom-tools-server";
import { canCreate, subjectGateOpen } from "@/lib/custom-tools-policy";
import { SUBJECTS } from "@/lib/subjects";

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
    const { viewer } = resolved;
    return Response.json({
      items: SUBJECTS.map((s) => ({
        subject: s.value,
        label: s.label,
        canView: subjectGateOpen(viewer, s.value),
        canCreate: canCreate(viewer, s.value),
      })),
    });
  } catch (error) {
    console.error("[custom-tools/subjects] GET error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
