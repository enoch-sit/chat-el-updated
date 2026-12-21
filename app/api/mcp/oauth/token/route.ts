import { logOauth, oauthJson, oauthOptions, publicOrigin } from "@/lib/mcp/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function OPTIONS() {
  return oauthOptions();
}

export async function POST(req: Request) {
  const raw = await req.text();
  const params = new URLSearchParams(raw.startsWith("{") ? "" : raw);
  let grantType = params.get("grant_type");
  let clientId = params.get("client_id");
  let redirectUri = params.get("redirect_uri");
  if (raw.trimStart().startsWith("{")) {
    try {
      const body = JSON.parse(raw) as Record<string, unknown>;
      grantType = typeof body.grant_type === "string" ? body.grant_type : grantType;
      clientId = typeof body.client_id === "string" ? body.client_id : clientId;
      redirectUri = typeof body.redirect_uri === "string" ? body.redirect_uri : redirectUri;
    } catch {
      // Keep form values if the JSON body is unreadable.
    }
  }
  logOauth("token", {
    origin: publicOrigin(req),
    grant_type: grantType,
    client_id: clientId,
    redirect_uri: redirectUri,
    body_len: raw.length,
    has_authorization: Boolean(req.headers.get("authorization")),
  });
  return oauthJson(503, {
    error: "temporarily_unavailable",
    error_description: "OAuth token issue is not enabled yet; callback logging is.",
  });
}
