import { createMcpServer } from "@/lib/mcp/server";
import { createMcpHttpHandler } from "@/lib/mcp/http";
import type { McpToolContext } from "@/lib/mcp/tools/html-upload";
import { MCP_INSTRUCTIONS, mcpTools } from "@/lib/mcp/tools";
import { roleFilterOptions } from "@/lib/mcp/role-filter";
import { authenticateMcpRequest, serverToolContext } from "@/lib/mcp/server-backend";
import { publicOrigin, wwwAuthenticate } from "@/lib/mcp/oauth";

/**
 * Remote MCP endpoint (Streamable HTTP, protocol 2026-07-28 plus the legacy
 * `initialize` era). Authenticated by personal access tokens
 * (`Authorization: Bearer celpat_...`, managed at /account/access-tokens), not
 * by the session cookie. Admin, teacher and student tokens are accepted; each
 * sees only its role's tools. proxy.ts skips this path (see its matcher), so every
 * check happens here, in lib/mcp/http.ts.
 *
 * Env: MCP_ALLOWED_ORIGINS (comma-separated origins allowed when a request
 * carries an Origin header; default none), MCP_ALLOW_HTTP (1/true allows plain
 * HTTP behind nginx in production, for an HTTP-only deployment).
 */

export const runtime = "nodejs";

const server = createMcpServer<McpToolContext>({
  serverInfo: { name: "chat-el", version: "0.1.0" },
  instructions: MCP_INSTRUCTIONS,
  // No readLocalFile: the remote server never reads its own filesystem.
  tools: mcpTools({}),
  exposeUnexpectedErrors: false,
  onUnexpectedError: (err, tool) => console.error("[mcp] tool", tool, err),
  // tools/list and tools/call follow the token owner's role (lib/mcp/tool-access.ts).
  ...roleFilterOptions,
});

function allowedOrigins(): string[] {
  const origins: string[] = [];
  for (const entry of (process.env.MCP_ALLOWED_ORIGINS ?? "").split(",")) {
    const value = entry.trim();
    if (!value) continue;
    try {
      origins.push(new URL(value).origin);
    } catch {
      // Skip a malformed entry rather than failing every request.
    }
  }
  return origins;
}

const handler = createMcpHttpHandler({
  authenticate: authenticateMcpRequest,
  makeContext: serverToolContext,
  server,
  allowedOrigins,
  requireHttps: () =>
    process.env.NODE_ENV === "production" && !["1", "true"].includes(process.env.MCP_ALLOW_HTTP ?? ""),
  maxBodyBytes: 32 * 1024 * 1024,
  log: { info: console.info, warn: console.warn, error: console.error },
});

async function withOauthChallenge(req: Request, res: Response): Promise<Response> {
  if (res.status !== 401) return res;
  const headers = new Headers(res.headers);
  const invalidToken = Boolean(req.headers.get("authorization"));
  headers.set("WWW-Authenticate", wwwAuthenticate(publicOrigin(req), invalidToken));
  return new Response(res.body, { status: res.status, headers });
}

export async function POST(req: Request) {
  return withOauthChallenge(req, await handler.POST(req));
}

export async function GET(req: Request) {
  return handler.GET(req);
}

export async function DELETE(req: Request) {
  return handler.DELETE(req);
}
