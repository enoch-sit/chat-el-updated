import {
  jsonError,
  loadAppForViewer,
  parseToolFields,
  resolveAppViewer,
  toItem,
  type LeanTool,
} from "@/lib/custom-tools-server";
import { CustomTool } from "@/models/CustomTool";

type Context = { params: Promise<{ id: string }> };

/** GET /api/custom-tools/[id]: one app with its HTML and the caller's permissions. */
export async function GET(_req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const loaded = await loadAppForViewer(resolved.viewer, (await params).id);
    if (!loaded.ok) return loaded.response;
    return Response.json({ item: toItem(loaded.doc, loaded.perms, loaded.source, loaded.owner) });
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
    const loaded = await loadAppForViewer(resolved.viewer, (await params).id);
    if (!loaded.ok) return loaded.response;
    if (!loaded.perms.canEdit) return jsonError("無權修改此應用", 403, "forbidden");
    const parsed = parseToolFields(await req.json().catch(() => null), true);
    if (!parsed.ok) return jsonError(parsed.error, 400, "validation");
    const doc = await CustomTool.findByIdAndUpdate(
      loaded.doc._id,
      { $set: parsed.value },
      { returnDocument: "after" },
    ).lean<LeanTool | null>();
    if (!doc) return jsonError("Not found", 404, "not_found");
    return Response.json({ item: toItem(doc, loaded.perms, loaded.source, loaded.owner) });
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
    const loaded = await loadAppForViewer(resolved.viewer, (await params).id);
    if (!loaded.ok) return loaded.response;
    if (!loaded.perms.canDelete) return jsonError("無權刪除此應用", 403, "forbidden");
    const doc = await CustomTool.findByIdAndDelete(loaded.doc._id);
    if (!doc) return jsonError("Not found", 404, "not_found");
    return Response.json({ id: String(doc._id), deleted: true });
  } catch (error) {
    console.error("[custom-tools/id] DELETE error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
