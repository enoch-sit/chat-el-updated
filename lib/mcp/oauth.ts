/**
 * OAuth discovery, PKCE helpers, and Gemini callback logging for /api/mcp.
 *
 * Never log client secrets, tokens, codes, PKCE verifiers, or passwords.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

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

export const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
export const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
export const ACCESS_TTL_SEC = 3600;
export const REFRESH_TTL_SEC = 30 * 24 * 60 * 60;
export const CODE_TTL_MS = 5 * 60 * 1000;
export const REQUEST_TTL_MS = 10 * 60 * 1000;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function pkceS256(verifier: string): string {
  return createHash("sha256").update(verifier, "utf8").digest("base64url");
}

export function randomUrlToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function secretsEqual(left: string, right: string): boolean {
  const a = createHash("sha256").update(left, "utf8").digest();
  const b = createHash("sha256").update(right, "utf8").digest();
  return timingSafeEqual(a, b);
}

export function htmlEscape(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}

export function htmlResponse(status: number, html: string): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export function redirectWithParams(redirectUri: string, params: Record<string, string>): Response {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return new Response(null, {
    status: 302,
    headers: { Location: url.toString(), "Cache-Control": "no-store" },
  });
}
