/**
 * Probe the public MCP OAuth handshake Gemini uses against chat-el.
 *
 * Safe to run before OAuth is deployed (expect 401 without resource_metadata
 * and 404 on discovery / register / authorize) and after turn-1 is live.
 *
 * Prints status codes, WWW-Authenticate, whether registration_endpoint exists,
 * and whether a client_secret was returned. Never prints secrets, tokens,
 * codes, or PKCE verifiers.
 *
 * Usage:
 *   node scripts/probe-mcp-oauth.mjs
 *   node scripts/probe-mcp-oauth.mjs https://aifite.eduhk.hk
 *
 * Default base: https://aifite.eduhk.hk
 */

const DEFAULT_BASE = "https://aifite.eduhk.hk";
const MCP_PATH = "/api/mcp";
const REGISTER_PATH = "/api/mcp/oauth/register";
const AUTHORIZE_PATH = "/api/mcp/oauth/authorize";

/** Same shape as the working aiep Gemini callback, with this host in the suffix. */
const GEMINI_REDIRECT =
  "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-108967871521330362840-aifite_eduhk_hk";

const DISCOVERY_PATHS = [
  "/.well-known/oauth-protected-resource/api/mcp",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server",
  "/.well-known/openid-configuration",
];

const base = (process.argv[2] || process.env.CHAT_EL_MCP_BASE || DEFAULT_BASE).replace(/\/$/, "");

function line(label, value) {
  console.log(`${label}: ${value}`);
}

function redactJson(value) {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(redactJson);
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (
      typeof item === "string" &&
      /^(client_secret|access_token|refresh_token|code|code_verifier|code_challenge|password|authorization)$/i.test(key)
    ) {
      out[key] = `[redacted len=${item.length}]`;
      continue;
    }
    out[key] = redactJson(item);
  }
  return out;
}

async function readBody(res) {
  const text = await res.text();
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json") || text.trimStart().startsWith("{")) {
    try {
      return { kind: "json", json: JSON.parse(text), text };
    } catch {
      return { kind: "text", text };
    }
  }
  return { kind: "text", text };
}

function summarizeBody(parsed) {
  if (parsed.kind === "json") {
    return JSON.stringify(redactJson(parsed.json));
  }
  const snippet = parsed.text.replace(/\s+/g, " ").trim().slice(0, 160);
  return snippet || "(empty)";
}

async function request(method, url, init = {}) {
  const res = await fetch(url, { method, redirect: "manual", ...init });
  const parsed = await readBody(res);
  return { res, parsed };
}

console.log(`probe-mcp-oauth base=${base}`);
console.log(`redirect_uri=${GEMINI_REDIRECT}`);
console.log("");

// 1. Unauthenticated MCP POST. Gemini (and other MCP clients) start here.
{
  const url = `${base}${MCP_PATH}`;
  const { res, parsed } = await request("POST", url, {
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "probe-mcp-oauth", version: "0" },
      },
    }),
  });
  console.log("== 1. POST /api/mcp (no token) ==");
  line("url", url);
  line("status", res.status);
  line("WWW-Authenticate", res.headers.get("www-authenticate") || "(none)");
  line("body", summarizeBody(parsed));
  console.log("");
}

// 2. Discovery. Google tries oauth-authorization-server, then openid-configuration.
// MCP clients also read protected-resource metadata from the 401 challenge.
const discovery = {};
console.log("== 2. GET discovery ==");
for (const path of DISCOVERY_PATHS) {
  const url = `${base}${path}`;
  const { res, parsed } = await request("GET", url, {
    headers: { accept: "application/json" },
  });
  const json = parsed.kind === "json" ? parsed.json : null;
  const hasRegistration = Boolean(json && typeof json.registration_endpoint === "string" && json.registration_endpoint);
  discovery[path] = { status: res.status, json, hasRegistration };
  line("url", url);
  line("status", res.status);
  line("registration_endpoint", hasRegistration ? "yes" : "no");
  if (json) {
    line("issuer", json.issuer || "(none)");
    line("authorization_endpoint", json.authorization_endpoint || "(none)");
    line("token_endpoint", json.token_endpoint || "(none)");
    line("resource", json.resource || "(none)");
  } else {
    line("body", summarizeBody(parsed));
  }
  console.log("");
}

const asMeta =
  discovery["/.well-known/oauth-authorization-server"].json ||
  discovery["/.well-known/openid-configuration"].json ||
  null;
const registerUrl =
  (asMeta && typeof asMeta.registration_endpoint === "string" && asMeta.registration_endpoint) ||
  `${base}${REGISTER_PATH}`;
const authorizeBase =
  (asMeta && typeof asMeta.authorization_endpoint === "string" && asMeta.authorization_endpoint) ||
  `${base}${AUTHORIZE_PATH}`;

// 3. Gemini-shaped dynamic registration. Extra metadata matches the aiep capture.
let clientId = "";
{
  console.log("== 3. POST /api/mcp/oauth/register (Gemini-shaped) ==");
  line("url", registerUrl);
  const payload = {
    client_name: "Gemini",
    redirect_uris: [GEMINI_REDIRECT, "https://gemini.google.com/oauth/callback"],
    grant_types: ["authorization_code", "refresh_token", "client_credentials"],
    response_types: ["code", "token"],
    token_endpoint_auth_method: "private_key_jwt",
    scope: "mcp offline_access",
  };
  const { res, parsed } = await request("POST", registerUrl, {
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(payload),
  });
  const json = parsed.kind === "json" ? parsed.json : null;
  clientId = json && typeof json.client_id === "string" ? json.client_id : "";
  const secretReturned = Boolean(json && typeof json.client_secret === "string" && json.client_secret);
  line("status", res.status);
  line("client_id_returned", clientId ? "yes" : "no");
  line("client_secret_returned", secretReturned ? "yes" : "no");
  if (json) {
    line("token_endpoint_auth_method", json.token_endpoint_auth_method || "(none)");
    line("redirect_uris", Array.isArray(json.redirect_uris) ? json.redirect_uris.join(" ") : "(none)");
    if (json.error) line("error", json.error);
    if (json.error_description) line("error_description", json.error_description);
  } else {
    line("body", summarizeBody(parsed));
  }
  console.log("");
}

// 4. Authorize GET. Turn-1 logs the callback and returns a placeholder page.
{
  console.log("== 4. GET /api/mcp/oauth/authorize ==");
  const url = new URL(authorizeBase);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId || "probe-mcp-oauth-unregistered");
  url.searchParams.set("redirect_uri", GEMINI_REDIRECT);
  url.searchParams.set("state", "probe-mcp-oauth");
  url.searchParams.set("code_challenge", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("scope", "openid email mcp offline_access");
  url.searchParams.set("resource", `${base}${MCP_PATH}`);
  if (!clientId) line("client_id", "placeholder (registration returned none)");
  const { res, parsed } = await request("GET", url.toString(), {
    headers: { accept: "text/html,application/json" },
  });
  line("url", `${url.origin}${url.pathname}`);
  line("status", res.status);
  line("location", res.headers.get("location") || "(none)");
  line("content-type", res.headers.get("content-type") || "(none)");
  line("body", summarizeBody(parsed));
}
