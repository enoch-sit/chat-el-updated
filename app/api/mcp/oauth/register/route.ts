import { createHash, randomBytes } from "node:crypto";
import { connectDB } from "@/lib/mongodb";
import {
  hostOf,
  logOauth,
  oauthJson,
  oauthOptions,
  publicOrigin,
  redirectAllowed,
} from "@/lib/mcp/oauth";
import { OauthClient } from "@/models/OauthClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CLIENT_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export function OPTIONS() {
  return oauthOptions();
}

export async function POST(req: Request) {
  const origin = publicOrigin(req);
  const raw = await req.text();
  let meta: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) meta = parsed as Record<string, unknown>;
  } catch {
    meta = null;
  }

  const redirectUris = Array.isArray(meta?.redirect_uris) ? meta.redirect_uris.map((item) => String(item)) : [];
  logOauth("register", {
    origin,
    content_type: req.headers.get("content-type"),
    body_len: raw.length,
    client_name: typeof meta?.client_name === "string" ? meta.client_name : "",
    redirect_uris: redirectUris,
    grant_types: meta?.grant_types,
    response_types: meta?.response_types,
    token_endpoint_auth_method: meta?.token_endpoint_auth_method,
    scope: meta?.scope,
  });

  if (!meta) {
    logOauth("register_refused", { reason: "not_json" });
    return oauthJson(400, { error: "invalid_client_metadata", error_description: "Body must be JSON" });
  }
  if (redirectUris.length < 1 || redirectUris.length > 20) {
    logOauth("register_refused", { reason: `redirect_count:${redirectUris.length}`, redirect_uris: redirectUris });
    return oauthJson(400, { error: "invalid_redirect_uri", error_description: "redirect_uris needs 1 to 20 entries" });
  }

  const allowed = [...new Set(redirectUris.filter(redirectAllowed))].slice(0, 10);
  if (allowed.length === 0) {
    logOauth("register_refused", {
      reason: `redirect_host:${[...new Set(redirectUris.map(hostOf))].join(",")}`,
      redirect_uris: redirectUris,
    });
    return oauthJson(400, {
      error: "invalid_redirect_uri",
      error_description: "Only Google OAuth redirect URLs and loopback are accepted",
    });
  }

  const asked = meta.token_endpoint_auth_method;
  const method = asked === "none" || asked === "client_secret_post" || asked === "client_secret_basic" ? asked : "client_secret_basic";
  const clientId = `chat-el-client-${randomBytes(16).toString("hex")}`;
  const secret = method === "none" ? null : `chat-el-cs-${randomBytes(32).toString("base64url")}`;
  const clientName = typeof meta.client_name === "string" ? meta.client_name.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 80) : "";

  await connectDB();
  await OauthClient.create({
    clientId,
    clientName,
    redirectUris: allowed,
    authMethod: method,
    secretHash: secret ? createHash("sha256").update(secret).digest("hex") : null,
    expiresAt: new Date(Date.now() + CLIENT_TTL_MS),
  });

  logOauth("register_ok", { client_id: clientId, redirect_uris: allowed, auth_method: method });

  const body: Record<string, unknown> = {
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName || undefined,
    redirect_uris: allowed,
    token_endpoint_auth_method: method,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
  if (meta.scope) body.scope = "mcp";
  if (secret) {
    body.client_secret = secret;
    body.client_secret_expires_at = 0;
  }
  return oauthJson(201, body);
}
