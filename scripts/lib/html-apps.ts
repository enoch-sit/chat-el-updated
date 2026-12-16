/**
 * HTTP callers for the subject-app tools (lib/mcp/tools/html-apps.ts), shared
 * by the stdio MCP server (scripts/mcp-html-upload.ts) and the CLI
 * (scripts/upload-html.ts). Plug one into appsBackend():
 *
 *   - fetchApiCaller   sends the request to /api/custom-tools/** with the
 *                      user's session cookie (see scripts/lib/html-upload.ts
 *                      for auth and server settings), so the server applies
 *                      the same access rules as in the browser.
 *   - dryRunApiCaller  returns the request it would send, with no network and
 *                      no sign-in.
 *
 * fetchRole reads the account's role (GET /api/auth/me) so the stdio server
 * can list only that role's tools.
 */

import { unwrapApiResponse, type ApiCall, type ApiCaller } from "../../lib/mcp/tools/html-apps";
import { isMcpRole, type McpRole } from "../../lib/mcp/tool-access";
import { getSessionCookie, send, type ClientConfig } from "./html-upload";
import { tokenAuthSummary } from "./mcp-remote";

function routeOf(call: ApiCall): string {
  return call.query ? `${call.path}?${new URLSearchParams(call.query)}` : call.path;
}

export function fetchApiCaller(config: ClientConfig): ApiCaller {
  return async (call) => {
    const cookie = await getSessionCookie(config);
    const hasBody = call.body !== undefined;
    const res = await send(
      config,
      routeOf(call),
      {
        method: call.method,
        headers: hasBody ? { "Content-Type": "application/json" } : undefined,
        body: hasBody ? JSON.stringify(call.body) : undefined,
      },
      cookie,
    );
    return unwrapApiResponse(res);
  };
}

/** HTML is shown as its size, so a dry run does not echo whole pages. */
function redactBody(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const out: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  for (const key of ["html", "currentHtml"]) {
    const value = out[key];
    if (typeof value === "string") out[key] = `<${new TextEncoder().encode(value).length} bytes of HTML>`;
  }
  return out;
}

/**
 * The signed-in account's role from GET /api/auth/me, or null on any failure
 * (no credentials, network, non-2xx, bad JSON). Never throws.
 */
export async function fetchRole(config: ClientConfig): Promise<McpRole | null> {
  try {
    const cookie = await getSessionCookie(config);
    const res = await send(config, "/api/auth/me", { method: "GET" }, cookie);
    // Read the body either way so the connection is released before exit.
    const text = await res.text();
    if (!res.ok) return null;
    const body: unknown = JSON.parse(text);
    const role = body && typeof body === "object" ? (body as Record<string, unknown>).role : undefined;
    return isMcpRole(role) ? role : null;
  } catch {
    return null;
  }
}

function authOf(config: ClientConfig): string | null {
  // Token mode sends no request through this caller (scripts/lib/mcp-remote.ts),
  // but a dry run still names the credential that would be used.
  if (config.token) return tokenAuthSummary(config);
  if (config.session) return "session cookie from CHAT_EL_SESSION";
  if (config.username && config.password) {
    return "sign in via /api/auth/login with CHAT_EL_USERNAME/CHAT_EL_PASSWORD";
  }
  return null;
}

export function dryRunApiCaller(config: ClientConfig): ApiCaller {
  return async (call) => ({
    dryRun: true,
    request: {
      method: call.method,
      url: config.baseUrl + routeOf(call),
      body: redactBody(call.body),
      auth: authOf(config),
    },
  });
}
