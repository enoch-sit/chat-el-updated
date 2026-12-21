import { connectDB } from "@/lib/mongodb";
import {
  CODE_TTL_MS,
  PKCE_CHALLENGE,
  REQUEST_TTL_MS,
  hostOf,
  htmlResponse,
  logOauth,
  oauthOptions,
  publicOrigin,
  randomUrlToken,
  redirectAllowed,
  redirectWithParams,
  resourceUrl,
  sha256Hex,
} from "@/lib/mcp/oauth";
import { errorPage, signInPage } from "@/lib/mcp/oauth-pages";
import { verifyPassword } from "@/lib/password";
import { OauthAuthRequest } from "@/models/OauthAuthRequest";
import { OauthClient } from "@/models/OauthClient";
import { OauthCode } from "@/models/OauthCode";
import { User, resolveAuthProvider } from "@/models/User";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function OPTIONS() {
  return oauthOptions();
}

function resourceOk(origin: string, resource: string): boolean {
  if (!resource) return true;
  const expected = resourceUrl(origin);
  return resource === expected || resource === `${expected}/`;
}

export async function GET(req: Request) {
  const origin = publicOrigin(req);
  const url = new URL(req.url);
  const query = Object.fromEntries(url.searchParams.entries());
  logOauth("authorize", {
    origin,
    client_id: query.client_id,
    redirect_uri: query.redirect_uri,
    response_type: query.response_type,
    scope: query.scope,
    state_len: query.state?.length ?? 0,
    code_challenge: query.code_challenge,
    code_challenge_method: query.code_challenge_method,
    resource: query.resource,
  });

  if (query.response_type !== "code") {
    logOauth("authorize_refused", { reason: "response_type" });
    return htmlResponse(400, errorPage("response_type must be code"));
  }
  if (!query.client_id || !query.redirect_uri) {
    logOauth("authorize_refused", { reason: "missing_client_or_redirect" });
    return htmlResponse(400, errorPage("client_id and redirect_uri are required"));
  }
  if (!redirectAllowed(query.redirect_uri)) {
    logOauth("authorize_refused", { reason: `redirect_host:${hostOf(query.redirect_uri)}` });
    return htmlResponse(400, errorPage("redirect_uri is not allowed"));
  }
  if (query.code_challenge_method !== "S256" || !PKCE_CHALLENGE.test(query.code_challenge ?? "")) {
    logOauth("authorize_refused", { reason: "pkce" });
    return htmlResponse(400, errorPage("PKCE S256 is required"));
  }
  if (!resourceOk(origin, query.resource ?? "")) {
    logOauth("authorize_refused", { reason: "resource" });
    return htmlResponse(400, errorPage("resource does not match this MCP server"));
  }

  await connectDB();
  const client = await OauthClient.findOne({ clientId: query.client_id, expiresAt: { $gt: new Date() } });
  if (!client) {
    logOauth("authorize_refused", { reason: "unknown_client" });
    return htmlResponse(400, errorPage("Unknown or expired client"));
  }
  if (!client.redirectUris.includes(query.redirect_uri)) {
    logOauth("authorize_refused", { reason: "redirect_mismatch", redirect_uri: query.redirect_uri });
    return htmlResponse(400, errorPage("redirect_uri does not match the registered client"));
  }

  const requestId = randomUrlToken();
  await OauthAuthRequest.create({
    requestId,
    clientId: client.clientId,
    redirectUri: query.redirect_uri,
    state: query.state ?? "",
    codeChallenge: query.code_challenge,
    resource: query.resource || resourceUrl(origin),
    expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
  });

  logOauth("authorize_page", { client_id: client.clientId, redirect_uri: query.redirect_uri });
  return htmlResponse(
    200,
    signInPage({
      requestId,
      clientName: client.clientName || "Gemini",
      redirectHost: hostOf(query.redirect_uri),
    })
  );
}

export async function POST(req: Request) {
  const origin = publicOrigin(req);
  const form = await req.formData();
  const requestId = String(form.get("request_id") ?? "");
  const decision = String(form.get("decision") ?? "");
  const username = String(form.get("username") ?? "").toLowerCase().trim();
  const password = String(form.get("password") ?? "");

  await connectDB();
  const pending = await OauthAuthRequest.findOne({ requestId, expiresAt: { $gt: new Date() } });
  if (!pending) {
    logOauth("signin_refused", { reason: "unknown_request" });
    return htmlResponse(400, errorPage("This sign-in request expired. Start the connection again."));
  }

  const client = await OauthClient.findOne({ clientId: pending.clientId });
  const page = (error: string) =>
    htmlResponse(
      401,
      signInPage({
        requestId,
        clientName: client?.clientName || "Gemini",
        redirectHost: hostOf(pending.redirectUri),
        error,
      })
    );

  if (decision === "deny") {
    await pending.deleteOne();
    logOauth("signin_denied", { client_id: pending.clientId, redirect_uri: pending.redirectUri });
    return redirectWithParams(pending.redirectUri, {
      error: "access_denied",
      ...(pending.state ? { state: pending.state } : {}),
    });
  }

  if (!username || !password) {
    logOauth("signin_refused", { reason: "missing_credentials" });
    return page("用戶名和密碼不能為空");
  }

  const user = await User.findOne({ username });
  if (!user || resolveAuthProvider(user.authProvider) === "edconnect" || !user.hashedPassword) {
    logOauth("signin_refused", { reason: "bad_credentials" });
    return page("用戶名或密碼錯誤");
  }
  const passwordMatch = await verifyPassword(password, user.hashedPassword);
  if (!passwordMatch) {
    logOauth("signin_refused", { reason: "bad_credentials" });
    return page("用戶名或密碼錯誤");
  }

  const code = randomUrlToken();
  await OauthCode.create({
    codeHash: sha256Hex(code),
    clientId: pending.clientId,
    userId: user._id,
    redirectUri: pending.redirectUri,
    codeChallenge: pending.codeChallenge,
    resource: pending.resource || resourceUrl(origin),
    expiresAt: new Date(Date.now() + CODE_TTL_MS),
    usedAt: null,
  });
  await pending.deleteOne();

  logOauth("signin_ok", {
    client_id: pending.clientId,
    redirect_uri: pending.redirectUri,
    user_id: String(user._id),
  });
  return redirectWithParams(pending.redirectUri, {
    code,
    ...(pending.state ? { state: pending.state } : {}),
  });
}
