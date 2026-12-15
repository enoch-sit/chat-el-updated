import { jsonError, resolveAppViewer } from "@/lib/custom-tools-server";
import { getAppSharing, updateAppSharing } from "@/lib/custom-tools-service";
type Context = { params: Promise<{ id: string }> };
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
    return await getAppSharing(resolved.viewer, (await params).id);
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
    const id = (await params).id;
    const body = await req.json().catch(() => null);
    return await updateAppSharing(resolved.viewer, id, body);
  } catch (error) {
    console.error("[custom-tools/share] PATCH error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
