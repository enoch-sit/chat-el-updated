/**
 * Turn-1 OAuth discovery and callback-logging checks. No database, no network.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/test-mcp-oauth.ts
 */

import {
  authorizationServerMetadata,
  logSafeOauthFields,
  protectedResourceMetadata,
  pkceS256,
  publicOrigin,
  redirectAllowed,
  wwwAuthenticate,
} from "../lib/mcp/oauth";

let failures = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  if (ok) console.log(`  ok    ${label}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${label}${detail === undefined ? "" : ` :: ${JSON.stringify(detail)}`}`);
  }
}

const origin = "https://aifite.eduhk.hk";
const geminiRedirect =
  "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-5c2e1cad6398fe58a56627a9";

console.log("oauth discovery:");
const as = authorizationServerMetadata(origin);
check("issuer is the public origin", as.issuer === origin, as.issuer);
check("registration_endpoint is present", as.registration_endpoint === `${origin}/api/mcp/oauth/register`, as.registration_endpoint);
check("authorization_endpoint is present", as.authorization_endpoint === `${origin}/api/mcp/oauth/authorize`, as.authorization_endpoint);
check("token_endpoint is present", as.token_endpoint === `${origin}/api/mcp/oauth/token`, as.token_endpoint);
check("response_types_supported includes code", as.response_types_supported.includes("code"), as.response_types_supported);
check("PKCE S256 is advertised", as.code_challenge_methods_supported.includes("S256"), as.code_challenge_methods_supported);

const pr = protectedResourceMetadata(origin);
check("resource is /api/mcp", pr.resource === `${origin}/api/mcp`, pr.resource);
check("authorization_servers points at the issuer", pr.authorization_servers[0] === origin, pr.authorization_servers);

const challenge = wwwAuthenticate(origin, false);
check(
  "401 challenge carries resource_metadata",
  challenge ===
    'Bearer realm="chat-el-mcp", resource_metadata="https://aifite.eduhk.hk/.well-known/oauth-protected-resource/api/mcp"',
  challenge
);
check("invalid token challenge keeps error=invalid_token", wwwAuthenticate(origin, true).includes('error="invalid_token"'));

console.log("redirect allowlist:");
check("Gemini production /r/ callback is allowed", redirectAllowed(geminiRedirect), geminiRedirect);
check(
  "Gemini /a/ callback is allowed",
  redirectAllowed("https://oauth-redirect.googleusercontent.com/a/example")
);
check("sandbox host is allowed", redirectAllowed("https://oauth-redirect-sandbox.googleusercontent.com/r/example"));
check("loopback is allowed", redirectAllowed("http://127.0.0.1:8765/callback"));
check("foreign https host is refused", !redirectAllowed("https://evil.example/callback"));
check("plain aifite URL is refused as a redirect", !redirectAllowed("https://aifite.eduhk.hk/callback"));

console.log("log redaction:");
const logged = logSafeOauthFields({
  redirect_uris: [geminiRedirect],
  redirect_uri: geminiRedirect,
  client_secret: "super-secret",
  code_challenge: "abc",
  code: "xyz",
  client_name: "Gemini",
});
check("redirect_uris stay in the log", Array.isArray(logged.redirect_uris) && logged.redirect_uris[0] === geminiRedirect, logged);
check("redirect_uri stays in the log", logged.redirect_uri === geminiRedirect, logged);
check("client_secret is reduced to a length", logged.client_secret === undefined && logged.client_secret_len === 12, logged);
check("code is reduced to a length", logged.code === undefined && logged.code_len === 3, logged);
check("code_challenge is reduced to a length", logged.code_challenge === undefined && logged.code_challenge_len === 3, logged);

console.log("public origin:");
const req = new Request("http://app:3000/.well-known/oauth-authorization-server", {
  headers: { host: "aifite.eduhk.hk", "x-forwarded-proto": "https" },
});
check("forwarded proto and host win over the container URL", publicOrigin(req) === origin, publicOrigin(req));

console.log("pkce:");
check(
  "S256 matches the RFC 7636 example",
  pkceS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") === "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
);

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
