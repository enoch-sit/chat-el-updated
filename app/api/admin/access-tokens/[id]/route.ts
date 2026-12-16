import { adminRevoke } from "@/lib/access-tokens/service";
import { mongoTokenRepo } from "@/lib/access-tokens/mongo-repo";
import { internalError, resolveActor, toResponse } from "@/lib/access-tokens/route-helpers";

/**
 * DELETE /api/admin/access-tokens/[id] — revoke any account's token:
 * { id, revokedAt }. Admins only. Revoking twice keeps the first revokedAt.
 */

export const runtime = "nodejs";

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    const { id } = await params;
    return toResponse(await adminRevoke(mongoTokenRepo, caller.actor, { id }));
  } catch (err) {
    return internalError(err);
  }
}
