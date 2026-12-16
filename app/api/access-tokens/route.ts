import { createOwn, listOwn } from "@/lib/access-tokens/service";
import { mongoTokenRepo } from "@/lib/access-tokens/mongo-repo";
import { internalError, readJson, resolveActor, toResponse } from "@/lib/access-tokens/route-helpers";

/**
 * Personal access tokens for the remote MCP endpoint, managed by their owner
 * over the cookie session. Open to every role (admin, teacher, student); the
 * role decides which MCP tools the token reaches, not whether it can exist.
 * A token itself never authenticates this API (only /api/mcp accepts it), so a
 * leaked token cannot mint more. The plaintext token appears only in the POST
 * 201 body; tokenHash is never returned. Rules: lib/access-tokens/service.ts.
 *
 *   GET  /api/access-tokens[?userId=<id>]   { items, role, limit, defaultToken } (userId: admins only → { items })
 *   POST /api/access-tokens                 { name, expiresInDays? } -> 201 { token, item }
 */

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    const userId = new URL(req.url).searchParams.get("userId");
    return toResponse(await listOwn(mongoTokenRepo, caller.actor, { userId }));
  } catch (err) {
    return internalError(err);
  }
}

export async function POST(req: Request) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    const json = await readJson(req);
    if (!json.ok) return json.response;
    return toResponse(await createOwn(mongoTokenRepo, caller.actor, json.body));
  } catch (err) {
    return internalError(err);
  }
}
