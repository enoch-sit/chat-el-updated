import { connectDB } from "@/lib/mongodb";
import {
  ACCESS_TTL_SEC,
  PKCE_VERIFIER,
  REFRESH_TTL_SEC,
  logOauth,
  oauthJson,
  oauthOptions,
  pkceS256,
  publicOrigin,
  randomUrlToken,
  secretsEqual,
  sha256Hex,
} from "@/lib/mcp/oauth";
import { generateToken } from "@/lib/mcp/tokens";
import { AccessToken } from "@/models/AccessToken";
import { OauthClient } from "@/models/OauthClient";
import { OauthCode } from "@/models/OauthCode";
import { OauthRefresh } from "@/models/OauthRefresh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function OPTIONS() {
  return oauthOptions();
}

type TokenBody = {
  grant_type: string;
  client_id: string;
  client_secret: string;
  code: string;
  redirect_uri: string;
  code_verifier: string;
  refresh_token: string;
};

async function readBody(req: Request): Promise<TokenBody> {
  const raw = await req.text();
  const empty: TokenBody = {
    grant_type: "",
    client_id: "",
    client_secret: "",
    code: "",
    redirect_uri: "",
    code_verifier: "",
    refresh_token: "",
  };
  if (raw.trimStart().startsWith("{")) {
    try {
      const json = JSON.parse(raw) as Record<string, unknown>;
      for (const key of Object.keys(empty) as (keyof TokenBody)[]) {
        if (typeof json[key] === "string") empty[key] = json[key] as string;
      }
    } catch {
      // Keep empty fields if JSON is unreadable.
    }
  } else {
    const params = new URLSearchParams(raw);
    for (const key of Object.keys(empty) as (keyof TokenBody)[]) {
      empty[key] = params.get(key) ?? "";
    }
  }
  const basic = req.headers.get("authorization");
  if (basic && /^Basic /i.test(basic)) {
    try {
      const decoded = Buffer.from(basic.slice(6), "base64").toString("utf8");
      const idx = decoded.indexOf(":");
      if (idx >= 0) {
        if (!empty.client_id) empty.client_id = decoded.slice(0, idx);
        if (!empty.client_secret) empty.client_secret = decoded.slice(idx + 1);
      }
    } catch {
      // Ignore a malformed Basic header; client auth fails below.
    }
  }
  return empty;
}

async function clientOk(clientId: string, secret: string): Promise<boolean> {
  const client = await OauthClient.findOne({ clientId, expiresAt: { $gt: new Date() } });
  if (!client) return false;
  if (client.authMethod === "none") return true;
  if (!client.secretHash || !secret) return false;
  return secretsEqual(sha256Hex(secret), client.secretHash);
}

async function issueTokens(userId: string, clientId: string) {
  const access = generateToken();
  const refresh = `chat-el-rt-${randomUrlToken()}`;
  const accessDoc = await AccessToken.create({
    userId,
    name: "Gemini MCP",
    tokenHash: access.tokenHash,
    displayPrefix: access.displayPrefix,
    scopes: ["mcp"],
    expiresAt: new Date(Date.now() + ACCESS_TTL_SEC * 1000),
    origin: "user",
    createdBy: userId,
  });
  await OauthRefresh.create({
    tokenHash: sha256Hex(refresh),
    clientId,
    userId,
    accessTokenId: accessDoc._id,
    expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
    revokedAt: null,
  });
  return {
    access_token: access.token,
    token_type: "Bearer",
    expires_in: ACCESS_TTL_SEC,
    refresh_token: refresh,
    scope: "mcp",
  };
}

export async function POST(req: Request) {
  const body = await readBody(req);
  logOauth("token", {
    origin: publicOrigin(req),
    grant_type: body.grant_type,
    client_id: body.client_id,
    redirect_uri: body.redirect_uri,
    has_authorization: Boolean(req.headers.get("authorization")),
    code: body.code,
    code_verifier: body.code_verifier,
    refresh_token: body.refresh_token,
    client_secret: body.client_secret,
  });

  await connectDB();
  if (!(await clientOk(body.client_id, body.client_secret))) {
    logOauth("token_refused", { reason: "client_auth" });
    return oauthJson(401, { error: "invalid_client", error_description: "Client authentication failed" });
  }

  if (body.grant_type === "authorization_code") {
    if (!body.code || !PKCE_VERIFIER.test(body.code_verifier)) {
      logOauth("token_refused", { reason: "missing_code_or_verifier" });
      return oauthJson(400, { error: "invalid_request", error_description: "code and code_verifier are required" });
    }
    const row = await OauthCode.findOne({ codeHash: sha256Hex(body.code) });
    if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now() || row.clientId !== body.client_id) {
      logOauth("token_refused", { reason: "invalid_code" });
      return oauthJson(400, { error: "invalid_grant", error_description: "Invalid authorization code" });
    }
    if (body.redirect_uri && body.redirect_uri !== row.redirectUri) {
      logOauth("token_refused", { reason: "redirect_mismatch" });
      return oauthJson(400, { error: "invalid_grant", error_description: "redirect_uri mismatch" });
    }
    if (!secretsEqual(pkceS256(body.code_verifier), row.codeChallenge)) {
      logOauth("token_refused", { reason: "pkce_mismatch" });
      return oauthJson(400, { error: "invalid_grant", error_description: "PKCE verification failed" });
    }
    row.usedAt = new Date();
    await row.save();
    const tokens = await issueTokens(String(row.userId), row.clientId);
    logOauth("token_ok", { grant_type: "authorization_code", client_id: row.clientId, user_id: String(row.userId) });
    return oauthJson(200, tokens);
  }

  if (body.grant_type === "refresh_token") {
    if (!body.refresh_token) {
      logOauth("token_refused", { reason: "missing_refresh" });
      return oauthJson(400, { error: "invalid_request", error_description: "refresh_token is required" });
    }
    const row = await OauthRefresh.findOne({ tokenHash: sha256Hex(body.refresh_token) });
    if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now() || row.clientId !== body.client_id) {
      logOauth("token_refused", { reason: "invalid_refresh" });
      return oauthJson(400, { error: "invalid_grant", error_description: "Invalid refresh token" });
    }
    row.revokedAt = new Date();
    await row.save();
    await AccessToken.updateOne({ _id: row.accessTokenId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    const tokens = await issueTokens(String(row.userId), row.clientId);
    logOauth("token_ok", { grant_type: "refresh_token", client_id: row.clientId, user_id: String(row.userId) });
    return oauthJson(200, tokens);
  }

  logOauth("token_refused", { reason: `grant:${body.grant_type || "missing"}` });
  return oauthJson(400, { error: "unsupported_grant_type", error_description: "Use authorization_code or refresh_token" });
}
