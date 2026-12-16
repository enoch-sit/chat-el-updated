import { claimDefault } from "@/lib/access-tokens/service";
import { mongoTokenRepo } from "@/lib/access-tokens/mongo-repo";
import { internalError, readJson, resolveActor, toResponse } from "@/lib/access-tokens/route-helpers";

/**
 * POST /api/access-tokens/default — claim the account's default token. The
 * first claim creates it and returns the plaintext once (201 { issued: true,
 * token, item }); every later claim answers 200 { issued: false, token: null,
 * item }, also after the default token was revoked or expired. At the
 * active-token limit: 200 { issued: false, token: null, item: null, reason:
 * "limit" } and nothing is stored. An empty body is allowed.
 */

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const caller = await resolveActor();
    if (!caller.ok) return caller.response;
    const json = await readJson(req, { allowEmpty: true });
    if (!json.ok) return json.response;
    return toResponse(await claimDefault(mongoTokenRepo, caller.actor, json.body));
  } catch (err) {
    return internalError(err);
  }
}
