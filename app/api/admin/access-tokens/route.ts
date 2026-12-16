import { adminList } from "@/lib/access-tokens/service";
import { mongoTokenRepo } from "@/lib/access-tokens/mongo-repo";
import { internalError, resolveActor, toResponse } from "@/lib/access-tokens/route-helpers";

/**
 * GET /api/admin/access-tokens?userId&role&status&origin&q&page&pageSize —
 * tokens across all accounts, newest first: { items, total, page, pageSize }.
 * Admins only (database role; proxy.ts also gates /api/admin on the cookie).
 */

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    return toResponse(await adminList(mongoTokenRepo, caller.actor, { query: new URL(req.url).searchParams }));
  } catch (err) {
    return internalError(err);
  }
}
