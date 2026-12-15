import { jsonError, resolveAppViewer } from "@/lib/custom-tools-server";
import { deleteApp, getApp, updateApp } from "@/lib/custom-tools-service";
type Context = { params: Promise<{ id: string }> };
/** GET /api/custom-tools/[id]: one app with its HTML and the caller's permissions. */
export async function GET(_req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    return await getApp(resolved.viewer, (await params).id);
  } catch (error) {
    console.error("[custom-tools/id] GET error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
/**
 * PATCH /api/custom-tools/[id]: edit name, 簡介, group, icon, colour or HTML.
 * Needs `canEdit` (the creator or an admin). The subject cannot change.
 * Sharing and assignments have their own endpoints (./share, ./assignments).
 */
export async function PATCH(req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const id = (await params).id;
    const body = await req.json().catch(() => null);
    return await updateApp(resolved.viewer, id, body);
  } catch (error) {
    console.error("[custom-tools/id] PATCH error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
/**
 * DELETE /api/custom-tools/[id]. Needs `canDelete`. Deleting a shared or
 * assigned app also withdraws it from its audience: their next load is 404.
 */
export async function DELETE(_req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    return await deleteApp(resolved.viewer, (await params).id);
  } catch (error) {
    console.error("[custom-tools/id] DELETE error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
