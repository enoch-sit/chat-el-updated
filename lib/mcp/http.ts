/**
 * Streamable HTTP transport for the MCP core (protocol 2026-07-28, plus the
 * legacy `initialize` era). Stateless: JSON responses only, no SSE, no
 * sessions (Mcp-Session-Id is never minted or echoed), no CORS headers.
 *
 * Everything the handler needs from the outside world is injected (McpHttpDeps),
 * so scripts/test-mcp-http.ts drives it with an in-memory token store and a mock
 * backend, and app/api/mcp/route.ts wires the real ones.
 *
 * Pure module: no server-only / next / mongoose imports.
 */

import {
  ERR,
  LEGACY_VERSIONS,
  META_PROTOCOL_VERSION,
  MODERN_VERSIONS,
  isObject,
  requestEra,
  type JsonRpcId,
} from "./protocol";
import { parseBearer } from "./tokens";
import type { LegacyState, McpServer } from "./server";
import type { McpToolContext } from "./tools/html-upload";

export interface McpPrincipal {
  userId: string;
  tokenId: string;
  role: "admin" | "teacher" | "student";
}

export type AuthResult = { ok: true; principal: McpPrincipal } | { ok: false; status: 401 | 403; message: string };

export interface McpHttpDeps {
  /** bearer is the parsed token, or null when the header is missing or malformed. */
  authenticate(bearer: string | null): Promise<AuthResult>;
  makeContext(principal: McpPrincipal): McpToolContext;
  server: McpServer<McpToolContext>;
  /** Read per request (from env in production wiring). */
  allowedOrigins(): string[];
  requireHttps(): boolean;
  maxBodyBytes: number;
  log: { info(message: string): void; warn(message: string): void; error(message: string, err?: unknown): void };
}

export interface McpHttpHandler {
  POST(req: Request): Promise<Response>;
  GET(req: Request): Promise<Response>;
  DELETE(req: Request): Promise<Response>;
}

const REALM = 'Bearer realm="chat-el-mcp"';
/** A request without MCP-Protocol-Version MAY be treated as this version. */
const DEFAULT_LEGACY_VERSION = "2025-03-26";
const BASE64_SENTINEL = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/;

function baseHeaders(extra?: Record<string, string>): Headers {
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const [k, v] of Object.entries(extra ?? {})) headers.set(k, v);
  return headers;
}

function json(status: number, body: unknown, extra?: Record<string, string>): Response {
  const headers = baseHeaders(extra);
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(body), { status, headers });
}

function rpcError(
  status: number,
  code: number,
  message: string,
  id: JsonRpcId | null = null,
  extra?: Record<string, string>,
): Response {
  return json(status, { jsonrpc: "2.0", id, error: { code, message } }, extra);
}

/** Client-controlled text made safe for a single log line. */
function logSafe(value: unknown, max = 100): string {
  if (typeof value !== "string" || value === "") return "-";
  return value.replace(/[^\w./:@-]/g, "_").slice(0, max);
}

function originOf(value: string): string | null {
  try {
    const origin = new URL(value).origin;
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

/** Mcp-Name may be sent as =?base64?...?= for values that are not plain ASCII. Malformed → null. */
function decodeHeaderValue(value: string | null): string | null {
  if (value === null) return null;
  const match = BASE64_SENTINEL.exec(value);
  if (!match) return value;
  if (match[1].length % 4 !== 0) return null;
  try {
    const binary = atob(match[1]);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function acceptsJson(accept: string | null): boolean {
  if (accept === null || accept.trim() === "") return true;
  return accept
    .split(",")
    .map((part) => part.split(";")[0].trim().toLowerCase())
    .some((type) => type === "application/json" || type === "*/*" || type === "application/*");
}

type BodyResult = { ok: true; text: string } | { ok: false };

async function readBody(req: Request, max: number): Promise<BodyResult> {
  const length = Number(req.headers.get("content-length"));
  if (Number.isFinite(length) && length > max) return { ok: false };
  if (!req.body) return { ok: true, text: "" };

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return { ok: false };
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder("utf-8").decode(all) };
}

export function createMcpHttpHandler(deps: McpHttpDeps): McpHttpHandler {
  const { log } = deps;

  async function handlePost(req: Request, started: number): Promise<Response> {
    // 1. Origin: absent is fine (desktop clients send none); present must be allowlisted.
    const origin = req.headers.get("origin");
    if (origin !== null) {
      const normalized = originOf(origin);
      const allowed = deps
        .allowedOrigins()
        .map(originOf)
        .filter((o): o is string => o !== null);
      if (!normalized || !allowed.includes(normalized)) {
        log.warn(`[mcp] forbidden origin ${logSafe(origin, 200)}`);
        return rpcError(403, ERR.invalidRequest, "Forbidden origin");
      }
    }

    // 2. HTTPS (nginx sets X-Forwarded-Proto; the app is reachable only through it).
    const proto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim().toLowerCase();
    if (deps.requireHttps() && proto === "http") {
      log.warn("[mcp] rejected plain HTTP request");
      return rpcError(403, ERR.forbidden, "HTTPS is required");
    }

    // 3. Auth, before the body is read.
    const authorization = req.headers.get("authorization");
    const auth = await deps.authenticate(parseBearer(authorization));
    if (!auth.ok) {
      if (auth.status === 401) {
        const challenge = authorization !== null ? `${REALM}, error="invalid_token"` : REALM;
        return rpcError(401, ERR.unauthorized, auth.message, null, { "WWW-Authenticate": challenge });
      }
      return rpcError(403, ERR.forbidden, auth.message);
    }
    const { principal } = auth;
    const who = `user=${principal.userId} token=${principal.tokenId} role=${principal.role}`;

    // 4. Content-Type.
    if (!(req.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
      return rpcError(415, ERR.invalidRequest, "Content-Type must be application/json");
    }

    // 5. Accept.
    if (!acceptsJson(req.headers.get("accept"))) {
      return rpcError(406, ERR.invalidRequest, "Accept must allow application/json");
    }

    // 6. Body, capped.
    const body = await readBody(req, deps.maxBodyBytes);
    if (!body.ok) {
      log.info(`[mcp] request body too large ${who}`);
      return rpcError(413, ERR.invalidRequest, "Request body too large");
    }

    // 7. Parse: one JSON-RPC request or notification object.
    let msg: unknown;
    try {
      msg = JSON.parse(body.text);
    } catch {
      return rpcError(400, ERR.parse, "Parse error");
    }
    if (Array.isArray(msg)) return rpcError(400, ERR.invalidRequest, "Batch requests are not supported");
    if (!isObject(msg)) return rpcError(400, ERR.invalidRequest, "Invalid request");
    const rawId = msg.id;
    const id: JsonRpcId | null = typeof rawId === "string" || typeof rawId === "number" ? rawId : null;
    const hasId = "id" in msg;
    if (
      msg.jsonrpc !== "2.0" ||
      typeof msg.method !== "string" ||
      (hasId && id === null) ||
      ("result" in msg || "error" in msg)
    ) {
      return rpcError(400, ERR.invalidRequest, "Invalid request", id);
    }
    const method = msg.method;

    // 8. Notifications are accepted and not dispatched.
    if (!hasId) return new Response(null, { status: 202, headers: baseHeaders() });

    // 9. Era and header validation.
    const params = msg.params;
    const era = requestEra(params);
    const headerVersion = req.headers.get("mcp-protocol-version");
    let legacy: LegacyState;
    if (era === "modern") {
      const meta = (params as Record<string, unknown>)._meta as Record<string, unknown>;
      let mismatch: string | null = null;
      if (headerVersion === null || headerVersion !== meta[META_PROTOCOL_VERSION]) {
        mismatch = "MCP-Protocol-Version";
      } else if (req.headers.get("mcp-method") !== method) {
        mismatch = "Mcp-Method";
      } else if (
        method === "tools/call" &&
        decodeHeaderValue(req.headers.get("mcp-name")) !== (params as Record<string, unknown>).name
      ) {
        mismatch = "Mcp-Name";
      }
      if (mismatch) return rpcError(400, ERR.headerMismatch, `Header mismatch: ${mismatch}`, id);
      legacy = { version: null };
    } else {
      if (headerVersion !== null && MODERN_VERSIONS.includes(headerVersion)) {
        return rpcError(400, ERR.headerMismatch, "Header mismatch: MCP-Protocol-Version", id);
      }
      if (headerVersion !== null && !LEGACY_VERSIONS.includes(headerVersion)) {
        return rpcError(400, ERR.invalidRequest, "Unsupported MCP-Protocol-Version", id);
      }
      legacy = { version: method === "initialize" ? null : (headerVersion ?? DEFAULT_LEGACY_VERSION) };
    }

    // 10. Dispatch.
    const response = await deps.server.handleMessage(msg, deps.makeContext(principal), legacy);
    if (!response) return new Response(null, { status: 202, headers: baseHeaders() });

    // 11. Status: modern errors map to HTTP statuses; legacy clients always get 200.
    let status = 200;
    if (era === "modern" && "error" in response) {
      if (response.error.code === ERR.methodNotFound) status = 404;
      else if (response.error.code === ERR.unsupportedProtocolVersion) status = 400;
    }

    // 12. One line per request. Never arguments, HTML, headers or the token.
    const tool =
      method === "tools/call" && isObject(params) ? ` ${logSafe(params.name)}` : "";
    log.info(`[mcp] ${logSafe(method)}${tool} ${who} era=${era} status=${status} ${Date.now() - started}ms`);
    return json(status, response);
  }

  function methodNotAllowed(): Response {
    return rpcError(405, ERR.invalidRequest, "Method not allowed", null, { Allow: "POST" });
  }

  return {
    async POST(req) {
      const started = Date.now();
      try {
        return await handlePost(req, started);
      } catch (err) {
        log.error("[mcp] unhandled", err);
        return rpcError(500, ERR.internal, "Internal error");
      }
    },
    async GET() {
      return methodNotAllowed();
    },
    async DELETE() {
      return methodNotAllowed();
    },
  };
}
