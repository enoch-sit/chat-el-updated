/**
 * Client of the remote MCP endpoint (POST <base>/api/mcp) for token mode: with
 * CHAT_EL_MCP_TOKEN set, the stdio server (scripts/mcp-html-upload.ts) and the
 * CLI (scripts/upload-html.ts) send every tool call here with the bearer token
 * instead of calling the web routes with a session cookie. The endpoint takes
 * the role from the token's owner, lists only that role's tools and checks
 * every call, so this file has no role rules.
 *
 * Each call is one stateless request in the 2026-07-28 era (per-request _meta,
 * no handshake). Redirects are never followed. The token goes only in the
 * Authorization header and is never printed; tokenAuthSummary shows its
 * 12-character display prefix.
 */

import {
  META_CLIENT_CAPABILITIES,
  META_PROTOCOL_VERSION,
  MODERN_VERSIONS,
  ToolError,
  isObject,
} from "../../lib/mcp/protocol";
import { UploadError, type ClientConfig } from "./html-upload";

const PROTOCOL_VERSION = MODERN_VERSIONS[0];
/** Same length as the displayPrefix stored for every token. */
const PREFIX_LENGTH = 12;

export interface RemoteMcpClient {
  /** Names in the remote tools/list (the tools the token's role can use). */
  listToolNames(): Promise<Set<string>>;
  /** structuredContent of a successful call; ToolError / UploadError otherwise. */
  callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
}

/** "access token celpat_AbCdE… (CHAT_EL_MCP_TOKEN)", or null without a token. */
export function tokenAuthSummary(config: ClientConfig): string | null {
  return config.token ? `access token ${config.token.slice(0, PREFIX_LENGTH)}… (CHAT_EL_MCP_TOKEN)` : null;
}

export function mcpEndpoint(config: ClientConfig): string {
  return `${config.baseUrl}/api/mcp`;
}

export function remoteMcpClient(config: ClientConfig): RemoteMcpClient {
  if (!config.token) throw new UploadError("No access token. Set CHAT_EL_MCP_TOKEN.", 401);
  const token = config.token;
  let nextId = 1;

  async function request(method: string, params: Record<string, unknown>, name?: string): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "MCP-Protocol-Version": PROTOCOL_VERSION,
      "Mcp-Method": method,
    };
    // Tool names are ASCII, so no =?base64?…?= encoding is needed.
    if (name !== undefined) headers["Mcp-Name"] = name;
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: nextId++,
      method,
      params: {
        ...params,
        _meta: { [META_PROTOCOL_VERSION]: PROTOCOL_VERSION, [META_CLIENT_CAPABILITIES]: {} },
      },
    });

    let res: Response;
    try {
      res = await fetch(mcpEndpoint(config), { method: "POST", headers, body, redirect: "manual" });
    } catch (err) {
      throw new UploadError(`Cannot reach ${config.baseUrl}: ${err instanceof Error ? err.message : String(err)}`);
    }
    // Always read the body, so the connection is released.
    const text = await res.text().catch(() => "");
    let reply: unknown = null;
    try {
      reply = text ? JSON.parse(text) : null;
    } catch {
      reply = null;
    }
    const rpcError = isObject(reply) && isObject(reply.error) ? reply.error : null;
    const rpcMessage = rpcError && typeof rpcError.message === "string" ? rpcError.message : null;

    if (res.status === 401) {
      throw new UploadError(
        `Access token rejected: ${rpcMessage ?? "unauthorized"}. Check it on /account/access-tokens.`,
        401,
      );
    }
    if (!res.ok || !isObject(reply)) {
      throw new UploadError(`MCP endpoint returned HTTP ${res.status}${rpcMessage ? `: ${rpcMessage}` : ""}`);
    }
    if (rpcError) throw new ToolError(rpcMessage ?? "MCP error");
    if (!isObject(reply.result)) throw new UploadError(`MCP endpoint returned HTTP ${res.status}`);
    return reply.result;
  }

  return {
    async listToolNames() {
      const result = await request("tools/list", {});
      const tools = Array.isArray(result.tools) ? result.tools : [];
      return new Set(tools.filter(isObject).map((t) => String(t.name)));
    },
    async callTool(name, args) {
      const result = await request("tools/call", { name, arguments: args }, name);
      if (result.isError === true) {
        const content = Array.isArray(result.content) ? result.content : [];
        const first = isObject(content[0]) && typeof content[0].text === "string" ? content[0].text : "Tool call failed";
        throw new ToolError(first);
      }
      return isObject(result.structuredContent) ? result.structuredContent : {};
    },
  };
}

/** HTML is shown as its size, so a dry run does not echo whole pages. */
function redactArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...args };
  for (const key of ["html", "currentHtml"]) {
    const value = out[key];
    if (typeof value === "string") out[key] = `<${new TextEncoder().encode(value).length} bytes of HTML>`;
  }
  return out;
}

/** A callTool that sends nothing and returns the request it would send. */
export function dryRunToolCall(config: ClientConfig) {
  return async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => ({
    dryRun: true,
    request: {
      method: "POST",
      url: mcpEndpoint(config),
      rpc: `tools/call ${name}`,
      body: redactArgs(args),
      auth: tokenAuthSummary(config),
    },
  });
}
