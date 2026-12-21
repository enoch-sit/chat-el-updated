/**
 * OAuth discovery and Gemini callback logging for /api/mcp.
 *
 * Turn 1 of the Gemini connection: advertise OAuth, accept dynamic client
 * registration, and log the redirect URIs Gemini actually sends. Sign-in and
 * token issue come after those URIs are known from the logs.
 *
 * Never log client secrets, tokens, codes, PKCE verifiers, or passwords.
 */

export const MCP_RESOURCE_PATH = "/api/mcp";
export const OAUTH_REGISTER_PATH = "/api/mcp/oauth/register";
export const OAUTH_AUTHORIZE_PATH = "/api/mcp/oauth/authorize";
export const OAUTH_TOKEN_PATH = "/api/mcp/oauth/token";
export const PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource/api/mcp";

/** Google connected-apps redirect hosts, plus loopback for native clients. */
export const REDIRECT_PATTERNS: readonly RegExp[] = [
  /^https:\/\/oauth-redirect(-sandbox|-test)?\.googleusercontent\.com\/(r|a)\/[A-Za-z0-9._~-][A-Za-z0-9._~\/-]{0,200}$/,
  /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?(\/[A-Za-z0-9._~\/-]{0,200})?$/,
];

export function redirectAllowed(uri: unknown): uri is string {
  return typeof uri === "string" && uri.length <= 300 && REDIRECT_PATTERNS.some((pattern) => pattern.test(uri));
}

export function publicOrigin(req: Request): string {
  const url = new URL(req.url);
  const proto = (req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "")).split(",")[0].trim() || "https";
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host).split(",")[0].trim();
  return `${proto}://${host}`;
}

export function resourceUrl(origin: string): string {
  return `${origin.replace(/\/$/, "")}${MCP_RESOURCE_PATH}`;
}

export function protectedResourceMetadataUrl(origin: string): string {
  return `${origin.replace(/\/$/, "")}${PROTECTED_RESOURCE_PATH}`;
}

export function wwwAuthenticate(origin: string, invalidToken: boolean): string {
  const challenge = `Bearer realm="chat-el-mcp", resource_metadata="${protectedResourceMetadataUrl(origin)}"`;
  return invalidToken ? `${challenge}, error="invalid_token"` : challenge;
}

export function authorizationServerMetadata(origin: string) {
  const issuer = origin.replace(/\/$/, "");
  return {
    issuer,
    authorization_endpoint: `${issuer}${OAUTH_AUTHORIZE_PATH}`,
    token_endpoint: `${issuer}${OAUTH_TOKEN_PATH}`,
    registration_endpoint: `${issuer}${OAUTH_REGISTER_PATH}`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
    scopes_supported: ["mcp"],
  };
}

export function protectedResourceMetadata(origin: string) {
  const issuer = origin.replace(/\/$/, "");
  return {
    resource: resourceUrl(issuer),
    authorization_servers: [issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: ["mcp"],
  };
}

export function oauthJson(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, content-type, accept, mcp-protocol-version",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    },
  });
}

export function oauthOptions(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, content-type, accept, mcp-protocol-version",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Max-Age": "600",
    },
  });
}

const SECRET_KEYS = new Set([
  "client_secret",
  "code",
  "code_verifier",
  "code_challenge",
  "access_token",
  "refresh_token",
  "password",
  "authorization",
]);

/** Log-safe copy: secrets become lengths, redirect URIs stay intact. */
export function logSafeOauthFields(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SECRET_KEYS.has(key)) {
      out[`${key}_len`] = typeof value === "string" ? value.length : 0;
      continue;
    }
    if (key === "redirect_uris" && Array.isArray(value)) {
      out.redirect_uris = value.map((item) => String(item).slice(0, 300));
      continue;
    }
    if (key === "redirect_uri" && typeof value === "string") {
      out.redirect_uri = value.slice(0, 300);
      continue;
    }
    if (typeof value === "string") out[key] = value.slice(0, 200);
    else if (typeof value === "number" || typeof value === "boolean" || value == null) out[key] = value;
    else if (Array.isArray(value)) out[key] = value.map((item) => String(item).slice(0, 80)).slice(0, 20);
  }
  return out;
}

export function logOauth(event: string, fields: Record<string, unknown> = {}): void {
  console.info(`[mcp-oauth] ${JSON.stringify({ event, ...logSafeOauthFields(fields) })}`);
}

export function hostOf(uri: unknown): string {
  try {
    return new URL(String(uri)).host.slice(0, 80) || "none";
  } catch {
    return "unparsable";
  }
}
