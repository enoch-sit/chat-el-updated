/**
 * Transport-neutral MCP core: JSON-RPC envelope checks, era detection,
 * server/discover, initialize, ping (legacy only), tools/list and tools/call.
 *
 * Transports own framing and state. stdio passes one LegacyState for the whole
 * process; HTTP builds one per request from the MCP-Protocol-Version header.
 */

import {
  CACHE_HINTS,
  ERR,
  LEGACY_VERSIONS,
  META_CLIENT_CAPABILITIES,
  META_PROTOCOL_VERSION,
  META_SERVER_INFO,
  MODERN_VERSIONS,
  RpcError,
  ToolError,
  isObject,
  type JsonRpcId,
  type JsonRpcResponse,
  type Params,
  type ToolDefinition,
} from "./protocol";

export interface ToolHandler<Ctx> {
  definition: ToolDefinition;
  /** Throws ToolError for user-facing failures. */
  call(args: Record<string, unknown>, ctx: Ctx): Promise<unknown>;
}

/** Version agreed by a legacy `initialize`; null until a legacy client initializes. */
export interface LegacyState {
  version: string | null;
}

export interface McpServerOptions<Ctx> {
  serverInfo: { name: string; version: string };
  instructions: string;
  tools: ToolHandler<Ctx>[];
  /** stdio: true (local user sees "Unexpected error: <message>"); HTTP: false ("Internal error"). */
  exposeUnexpectedErrors: boolean;
  onUnexpectedError?(err: unknown, toolName: string): void;
  /**
   * Names of the tools this caller may see and call; null means all. Resolved
   * once per tools/list or tools/call. Hidden tools are left out of tools/list
   * and refused with -32003 before dispatch.
   */
  visibleTools?(ctx: Ctx): Promise<ReadonlySet<string> | null>;
  /** Caller label for the -32003 message, e.g. "student"; empty omits it. */
  describeCaller?(ctx: Ctx): string;
}

export interface McpServer<Ctx> {
  /** Sorted by name, computed once. */
  definitions: ToolDefinition[];
  /** Envelope check + dispatch. Returns null for notifications. Never throws. */
  handleMessage(msg: unknown, ctx: Ctx, legacy: LegacyState): Promise<JsonRpcResponse | null>;
}

const CAPABILITIES = { tools: {} };

function errorResponse(id: JsonRpcId | null, code: number, message: string, data?: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } };
}

export function createMcpServer<Ctx>(options: McpServerOptions<Ctx>): McpServer<Ctx> {
  const { serverInfo, instructions } = options;
  const handlers = [...options.tools].sort((a, b) =>
    a.definition.name < b.definition.name ? -1 : a.definition.name > b.definition.name ? 1 : 0,
  );
  const definitions = handlers.map((h) => h.definition);
  const byName = new Map(handlers.map((h) => [h.definition.name, h]));

  async function visibleSet(ctx: Ctx): Promise<ReadonlySet<string> | null> {
    return options.visibleTools ? options.visibleTools(ctx) : null;
  }

  /** Sorted definitions this caller may see, and whether a filter applied. */
  async function listTools(ctx: Ctx): Promise<{ tools: ToolDefinition[]; filtered: boolean }> {
    const set = await visibleSet(ctx);
    if (set === null) return { tools: definitions, filtered: false };
    return { tools: definitions.filter((d) => set.has(d.name)), filtered: true };
  }

  /** tools/call for both eras. Unknown tools and bad params are protocol errors; failures are tool results. */
  async function toolsCall(params: Params, ctx: Ctx) {
    const name = params.name;
    const handler = typeof name === "string" ? byName.get(name) : undefined;
    if (!handler) throw new RpcError(ERR.invalidParams, `Unknown tool: ${String(name)}`);
    const set = await visibleSet(ctx);
    if (set !== null && !set.has(handler.definition.name)) {
      const role = options.describeCaller?.(ctx) ?? "";
      throw new RpcError(
        ERR.forbidden,
        `Tool not available for your account${role ? ` (role: ${role})` : ""}: ${handler.definition.name}`,
        { tool: handler.definition.name, role },
      );
    }
    const args = params.arguments ?? {};
    if (!isObject(args)) throw new RpcError(ERR.invalidParams, "arguments must be an object");

    try {
      const result = await handler.call(args, ctx);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    } catch (err) {
      let text: string;
      if (err instanceof ToolError) {
        text = err.status ? `${err.message} (HTTP ${err.status}${err.code ? `, ${err.code}` : ""})` : err.message;
      } else {
        options.onUnexpectedError?.(err, handler.definition.name);
        text = options.exposeUnexpectedErrors
          ? `Unexpected error: ${err instanceof Error ? err.message : String(err)}`
          : "Internal error";
      }
      return { content: [{ type: "text", text }], isError: true };
    }
  }

  /** 2026-07-28: stateless, version and capabilities from this request's `_meta`. */
  async function handleModern(method: string, params: Params, meta: Params, ctx: Ctx): Promise<unknown> {
    const version = meta[META_PROTOCOL_VERSION] as string;
    if (!MODERN_VERSIONS.includes(version)) {
      throw new RpcError(ERR.unsupportedProtocolVersion, "Unsupported protocol version", {
        supported: MODERN_VERSIONS,
        requested: version,
      });
    }
    if (!isObject(meta[META_CLIENT_CAPABILITIES])) {
      throw new RpcError(ERR.invalidParams, `Missing required _meta field ${META_CLIENT_CAPABILITIES}`);
    }

    let result: Record<string, unknown>;
    switch (method) {
      case "server/discover":
        result = { supportedVersions: MODERN_VERSIONS, capabilities: CAPABILITIES, instructions, ...CACHE_HINTS };
        break;
      case "tools/list": {
        // A filtered list differs per caller, so shared caches must not reuse it.
        const { tools, filtered } = await listTools(ctx);
        result = filtered ? { tools, ttlMs: CACHE_HINTS.ttlMs, cacheScope: "private" } : { tools, ...CACHE_HINTS };
        break;
      }
      case "tools/call":
        result = await toolsCall(params, ctx);
        break;
      default:
        // Includes ping and logging/setLevel, removed in 2026-07-28.
        throw new RpcError(ERR.methodNotFound, `Method not found: ${method}`);
    }
    return { resultType: "complete", ...result, _meta: { [META_SERVER_INFO]: serverInfo } };
  }

  /** Pre-2026 clients after `initialize`. */
  async function handleLegacy(method: string, params: Params, ctx: Ctx): Promise<unknown> {
    switch (method) {
      case "ping":
        return {};
      case "tools/list":
        return { tools: (await listTools(ctx)).tools };
      case "tools/call":
        return toolsCall(params, ctx);
      default:
        throw new RpcError(ERR.methodNotFound, `Method not found: ${method}`);
    }
  }

  function initialize(params: Params, legacy: LegacyState) {
    const requested = params.protocolVersion;
    // Answer with the requested version only if we implement it; otherwise offer
    // our latest legacy version and let the client decide.
    const version =
      typeof requested === "string" && LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0];
    legacy.version = version;
    return { protocolVersion: version, capabilities: CAPABILITIES, serverInfo, instructions };
  }

  async function dispatch(method: string, params: Params, ctx: Ctx, legacy: LegacyState): Promise<unknown> {
    if (method === "initialize") return initialize(params, legacy);

    const meta = params._meta;
    if (isObject(meta) && META_PROTOCOL_VERSION in meta) {
      if (typeof meta[META_PROTOCOL_VERSION] !== "string") {
        throw new RpcError(ERR.invalidParams, `_meta ${META_PROTOCOL_VERSION} must be a string`);
      }
      return handleModern(method, params, meta, ctx);
    }
    if (legacy.version) return handleLegacy(method, params, ctx);
    throw new RpcError(
      ERR.invalidParams,
      `Missing required _meta field ${META_PROTOCOL_VERSION}. Send it on every request ` +
        `(supported: ${MODERN_VERSIONS.join(", ")}), or call initialize first ` +
        `(supported: ${LEGACY_VERSIONS.join(", ")}).`,
    );
  }

  async function handleMessage(msg: unknown, ctx: Ctx, legacy: LegacyState): Promise<JsonRpcResponse | null> {
    if (!isObject(msg)) return errorResponse(null, ERR.invalidRequest, "Invalid request");

    const hasId = "id" in msg;
    const id = msg.id;
    if (
      msg.jsonrpc !== "2.0" ||
      typeof msg.method !== "string" ||
      (hasId && typeof id !== "string" && typeof id !== "number")
    ) {
      return errorResponse(typeof id === "string" || typeof id === "number" ? id : null, ERR.invalidRequest, "Invalid request");
    }
    // Notifications never get a reply; the transport handles cancellation.
    if (!hasId) return null;

    const requestId = id as JsonRpcId;
    const params = msg.params === undefined ? {} : msg.params;
    if (!isObject(params)) return errorResponse(requestId, ERR.invalidParams, "params must be an object");

    try {
      return { jsonrpc: "2.0", id: requestId, result: await dispatch(msg.method, params, ctx, legacy) };
    } catch (err) {
      if (err instanceof RpcError) return errorResponse(requestId, err.code, err.message, err.data);
      options.onUnexpectedError?.(err, msg.method);
      return errorResponse(requestId, ERR.internal, "Internal error");
    }
  }

  return { definitions, handleMessage };
}
