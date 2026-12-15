/**
 * MCP protocol constants and types shared by the stdio server
 * (scripts/mcp-html-upload.ts) and the Streamable HTTP endpoint (lib/mcp/http.ts).
 *
 * Pure module: no imports, so tsx scripts and Next route handlers can both use it.
 *
 * Two eras are supported:
 *   - Modern, protocol 2026-07-28: no handshake, every request carries `_meta`
 *     protocolVersion and clientCapabilities.
 *   - Legacy, protocols 2024-11-05 .. 2025-11-25: `initialize` negotiates a
 *     version, then requests carry no `_meta`.
 */

/** Per-request-metadata versions, newest first. */
export const MODERN_VERSIONS: readonly string[] = ["2026-07-28"];
/** `initialize`-handshake versions, newest first. */
export const LEGACY_VERSIONS: readonly string[] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export const META_PROTOCOL_VERSION = "io.modelcontextprotocol/protocolVersion";
export const META_CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
export const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";

export const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  unsupportedProtocolVersion: -32022,
  headerMismatch: -32020,
  unauthorized: -32001,
  forbidden: -32003,
} as const;

/** The tool list is static and the same for every caller. */
export const CACHE_HINTS = { ttlMs: 3_600_000, cacheScope: "public" } as const;

export type JsonRpcId = string | number;
export type Params = Record<string, unknown>;

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId | null; error: JsonRpcError };

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

/** A JSON-RPC protocol error (becomes the `error` member of the response). */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** A user-facing tool failure (becomes an `isError` tool result, not a protocol error). */
export class ToolError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** The API's error `code` (e.g. topic_closed, not_found), when there is one. */
    readonly code?: string,
  ) {
    super(message);
    this.name = "ToolError";
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "modern" iff the request's params carry `_meta` protocolVersion. */
export function requestEra(params: unknown): "modern" | "legacy" {
  if (!isObject(params)) return "legacy";
  const meta = params._meta;
  return isObject(meta) && META_PROTOCOL_VERSION in meta ? "modern" : "legacy";
}
