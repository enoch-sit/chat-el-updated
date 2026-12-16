import { adminAccount, adminCreate, adminSetLimit } from "@/lib/access-tokens/service";
import { mongoTokenRepo } from "@/lib/access-tokens/mongo-repo";
import { internalError, readJson, resolveActor, toResponse } from "@/lib/access-tokens/route-helpers";

/**
 * One account's access tokens, for admins (database role; proxy.ts also gates
 * /api/admin on the cookie).
 *
 *   GET   → { user, limit, items }
 *   POST  { name, expiresInDays? } → 201 { token, item } (plaintext to the admin, once)
 *   PATCH { limit: 0–50 | null }   → { limit }
 */

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Context) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    const { id } = await params;
    return toResponse(await adminAccount(mongoTokenRepo, caller.actor, { userId: id }));
  } catch (err) {
    return internalError(err);
  }
}

export async function POST(req: Request, { params }: Context) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    const json = await readJson(req);
    if (!json.ok) return json.response;
    const { id } = await params;
    return toResponse(await adminCreate(mongoTokenRepo, caller.actor, { userId: id, body: json.body }));
  } catch (err) {
    return internalError(err);
  }
}

export async function PATCH(req: Request, { params }: Context) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    const json = await readJson(req);
    if (!json.ok) return json.response;
    const { id } = await params;
    return toResponse(await adminSetLimit(mongoTokenRepo, caller.actor, { userId: id, body: json.body }));
  } catch (err) {
    return internalError(err);
  }
}
