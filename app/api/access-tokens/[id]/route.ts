import { revoke } from "@/lib/access-tokens/service";
import { mongoTokenRepo } from "@/lib/access-tokens/mongo-repo";
import { internalError, resolveActor, toResponse } from "@/lib/access-tokens/route-helpers";

/**
 * DELETE /api/access-tokens/[id] — revoke a personal access token. Any role
 * may revoke its own; an admin may revoke anyone's (incident response).
 * Another user's token id answers 404. The row is kept for audit with
 * revokedBy, and revoking twice keeps the first revokedAt.
 */

export const runtime = "nodejs";

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    const { id } = await params;
    return toResponse(await revoke(mongoTokenRepo, caller.actor, { id }));
  } catch (err) {
    return internalError(err);
  }
}
