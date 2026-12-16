import { adminTokenCounts } from "@/lib/access-tokens/service";
import { mongoTokenRepo } from "@/lib/access-tokens/mongo-repo";
import { internalError, resolveActor, toResponse } from "@/lib/access-tokens/route-helpers";

/**
 * GET /api/admin/access-tokens/counts?userIds=<id>,<id>,... (1–200 ids) —
 * per-account token counts for the admin accounts list:
 * { counts: { [userId]: { active, total, maxActive } } }, unknown ids omitted.
 * Admins only (database role; proxy.ts also gates /api/admin on the cookie).
 * The static "counts" segment wins over the sibling [id] route (DELETE only).
 */

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    return toResponse(await adminTokenCounts(mongoTokenRepo, caller.actor, { query: new URL(req.url).searchParams }));
  } catch (err) {
    return internalError(err);
  }
}
