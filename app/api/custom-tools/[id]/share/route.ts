import { pickShareableClassIds, shareableClasses } from "@/lib/diagram-sharing";
import {
  jsonError,
  loadAppForViewer,
  resolveAppViewer,
  type LeanTool,
} from "@/lib/custom-tools-server";
import { CustomTool } from "@/models/CustomTool";

type Context = { params: Promise<{ id: string }> };

const ADMIN_CREATED = "管理員建立的應用請使用指派";

/**
 * GET /api/custom-tools/[id]/share
 *
 * Feeds the 分享 dialog: the classes of the creator's school the app may be
 * shared with (any active class there this academic year, see
 * lib/diagram-sharing.ts), which are ticked now, and the 本校老師 switch. A
 * tool that was never shared starts from the classes the creator teaches.
 * Needs `canShare` (the creator or an admin); an admin editing a teacher's
 * share sees the teacher's classes.
 */
export async function GET(_req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const loaded = await loadAppForViewer(resolved.viewer, (await params).id);
    if (!loaded.ok) return loaded.response;
    if (!loaded.perms.canShare) return jsonError("無權分享此應用", 403, "forbidden");
    const { doc } = loaded;
    const { schoolId, classes, teacherClassIds } = await shareableClasses(String(doc.userId));
    if (schoolId === null) return jsonError(ADMIN_CREATED, 400, "validation");
    const listed = new Set(classes.map((c) => c.id));
    const source = doc.sharedClassIds?.length ? doc.sharedClassIds : teacherClassIds;
    return Response.json({
      classes,
      selectedClassIds: source.map(String).filter((cid) => listed.has(cid)),
      sharedWithStudents: !!doc.sharedWithStudents,
      sharedWithColleagues: !!doc.sharedWithColleagues,
    });
  } catch (error) {
    console.error("[custom-tools/share] GET error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}

/**
 * PATCH /api/custom-tools/[id]/share  { sharedWithStudents, classIds?, sharedWithColleagues? }
 *
 * Turning pupil sharing on needs at least one class from the creator's school;
 * ids outside that list are dropped rather than trusted. Turning it off keeps
 * the saved classes, so sharing again starts from the last choice.
 * `sharedWithColleagues` switches sharing with every teacher at the creator's
 * school; left out, it is unchanged.
 */
export async function PATCH(req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const loaded = await loadAppForViewer(resolved.viewer, (await params).id);
    if (!loaded.ok) return loaded.response;
    if (!loaded.perms.canShare) return jsonError("無權分享此應用", 403, "forbidden");
    const body = (await req.json().catch(() => null)) as {
      sharedWithStudents?: unknown;
      classIds?: unknown;
      sharedWithColleagues?: unknown;
    } | null;
    if (typeof body?.sharedWithStudents !== "boolean") {
      return jsonError("sharedWithStudents is required", 400, "validation");
    }
    if (body.sharedWithColleagues !== undefined && typeof body.sharedWithColleagues !== "boolean") {
      return jsonError("sharedWithColleagues must be a boolean", 400, "validation");
    }
    const { schoolId, classes } = await shareableClasses(String(loaded.doc.userId));
    if (schoolId === null) return jsonError(ADMIN_CREATED, 400, "validation");
    const update: Record<string, unknown> = { sharedWithStudents: body.sharedWithStudents };
    if (body.sharedWithColleagues !== undefined) update.sharedWithColleagues = body.sharedWithColleagues;
    if (body.sharedWithStudents) {
      if (!Array.isArray(body.classIds)) return jsonError("請選擇要分享的班別", 400, "validation");
      const chosen = pickShareableClassIds(body.classIds, classes);
      if (chosen.length === 0) return jsonError("請選擇最少一個本校班別", 400, "validation");
      update.sharedClassIds = chosen;
    }
    const doc = await CustomTool.findByIdAndUpdate(
      loaded.doc._id,
      { $set: update },
      { returnDocument: "after" },
    ).lean<LeanTool | null>();
    if (!doc) return jsonError("Not found", 404, "not_found");
    return Response.json({
      id: String(doc._id),
      sharedWithStudents: !!doc.sharedWithStudents,
      sharedClassIds: (doc.sharedClassIds ?? []).map(String),
      sharedWithColleagues: !!doc.sharedWithColleagues,
    });
  } catch (error) {
    console.error("[custom-tools/share] PATCH error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
