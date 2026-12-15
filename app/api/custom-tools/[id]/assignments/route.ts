import { jsonError, resolveAppViewer } from "@/lib/custom-tools-server";
import { getAppAssignments, replaceAppAssignments } from "@/lib/custom-tools-service";
type Context = { params: Promise<{ id: string }> };
// Admin assignments. This lives here rather than under /api/admin because
// proxy.ts gates /api/admin on the cookie role; the handler checks the
// database role itself (`canAssign`), so token callers from the remote MCP
// reach it too.
/** GET /api/custom-tools/[id]/assignments: the admin's audience list with labels and warnings. */
export async function GET(_req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    return await getAppAssignments(resolved.viewer, (await params).id);
  } catch (error) {
    console.error("[custom-tools/assignments] GET error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
/**
 * PUT /api/custom-tools/[id]/assignments  { assignments: [{ kind, id, roles? }] }
 *
 * Replaces the list. Every id must exist; otherwise nothing is saved and the
 * unknown ones are listed in `invalid`.
 */
export async function PUT(req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const id = (await params).id;
    const body = await req.json().catch(() => null);
    return await replaceAppAssignments(resolved.viewer, id, body);
  } catch (error) {
    console.error("[custom-tools/assignments] PUT error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
