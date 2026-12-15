/**
 * Local MCP server (stdio) that uploads HTML pages through the same API routes
 * and role checks as the web UI. The upload logic is shared with the CLI in
 * scripts/lib/html-upload.ts; see that file for auth and server settings.
 *
 * Written against the MCP stdio transport directly (newline-delimited JSON-RPC
 * 2.0) because the project has no MCP SDK dependency, and the stable SDK
 * (1.32.x) stops at protocol 2025-11-25. This server is "dual-era":
 *
 *   - Modern, protocol 2026-07-28 (https://modelcontextprotocol.io/specification/2026-07-28):
 *     no handshake. Every request carries `_meta`
 *     `io.modelcontextprotocol/protocolVersion` and `.../clientCapabilities`.
 *     Methods: server/discover, tools/list, tools/call. Every result has
 *     `resultType` and `_meta` serverInfo; discover and tools/list also carry
 *     `ttlMs`/`cacheScope`. An unsupported version gets
 *     UnsupportedProtocolVersion (-32022) listing the supported ones. ping and
 *     logging/setLevel were removed in this revision and get -32601.
 *   - Legacy, protocols 2024-11-05 .. 2025-11-25: `initialize` negotiates a
 *     version (the requested one if supported, otherwise our latest legacy
 *     version, never an arbitrary echo), then ping, tools/list, tools/call
 *     work without `_meta`.
 *
 * stdout carries protocol messages only; diagnostics go to stderr. On stdin
 * EOF the server finishes in-flight requests, flushes stdout, then exits.
 *
 * Protocol smoke test (no network beyond a local stub it starts itself):
 *   node node_modules/tsx/dist/cli.mjs scripts/test-mcp-html-upload.ts
 *
 * Example client entry (e.g. .kiro/settings/mcp.json). `--silent` matters:
 * without it npm prints a banner on stdout, which breaks the protocol. The
 * script must run with chat-el-updated as the working directory so the .env
 * files are found; `--prefix` does that.
 *   "chat-el-html-upload": {
 *     "command": "npm",
 *     "args": ["--prefix", "<path>/chat-el-updated", "run", "--silent", "mcp:html-upload"],
 *     "env": { "CHAT_EL_BASE_URL": "http://localhost:3000" }
 *   }
 * On Windows some clients need "command": "npm.cmd".
 * Put CHAT_EL_SESSION or CHAT_EL_USERNAME/CHAT_EL_PASSWORD in .env.local rather
 * than in the client config, so the secret is not in a shared settings file.
 */

import readline from "node:readline";
import { loadEnv } from "./lib/load-env";
import {
  MATERIAL_AUDIENCES,
  UploadError,
  configFromEnv,
  uploadDiagram,
  uploadMaterial,
  type HtmlSource,
} from "./lib/html-upload";

const SERVER_INFO = { name: "chat-el-html-upload", version: "0.2.0" };

/** Per-request-metadata versions, newest first. */
const MODERN_VERSIONS = ["2026-07-28"];
/** `initialize`-handshake versions, newest first. */
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const META_PROTOCOL_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";

const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  unsupportedProtocolVersion: -32022,
} as const;

/** The tool list is static and the same for every caller. */
const CACHE_HINTS = { ttlMs: 3_600_000, cacheScope: "public" } as const;

const CAPABILITIES = { tools: {} };

const INSTRUCTIONS =
  "Uploads local HTML pages into the chat-el web app with the signed-in user's own session: " +
  "upload_html_diagram saves a 圖解 (teachers), upload_html_material adds to the learning-material pool (admins).";

type JsonRpcId = string | number;
type Params = Record<string, unknown>;

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

const sourceProps = {
  filePath: { type: "string", description: "Absolute path to a local .html or .htm file." },
  html: { type: "string", description: "The HTML itself. Use instead of filePath." },
  filename: { type: "string", description: "File name to store (optional)." },
};

const TOOLS = [
  {
    name: "upload_html_diagram",
    title: "Upload HTML as 圖解",
    description:
      "Save an HTML page as a 圖解 (AI diagram) via POST /api/html-content. Teacher accounts only; " +
      "the school must have math:ai-diagram open. Saved private; share it from the web UI. " +
      "Pass toolKey to replace one of your own existing 圖解.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        toolKey: { type: "string", description: "Existing toolKey to replace (optional)." },
        ...sourceProps,
      },
      required: ["title"],
    },
    outputSchema: {
      type: "object",
      properties: {
        toolKey: { type: "string" },
        title: { type: "string" },
        sharedWithStudents: { type: "boolean" },
        updatedAt: { type: "string", description: "ISO 8601 timestamp." },
      },
      required: ["toolKey", "title", "sharedWithStudents", "updatedAt"],
    },
    annotations: {
      title: "Upload HTML as 圖解",
      readOnlyHint: false,
      // Passing toolKey overwrites an existing 圖解.
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "upload_html_material",
    title: "Upload HTML learning material",
    description:
      "Add an HTML page to the learning-material pool via POST /api/admin/learning-materials " +
      "(GridFS). Admin accounts only. Assign it to template groups from the admin UI.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        subject: { type: "string", description: "Subject key, e.g. english or math." },
        audience: { type: "string", enum: [...MATERIAL_AUDIENCES], description: "Default both." },
        description: { type: "string" },
        ...sourceProps,
      },
      required: ["title", "subject"],
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        subject: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        audience: { type: "string", enum: [...MATERIAL_AUDIENCES] },
        kind: { type: "string", enum: ["file", "link"] },
        filename: { type: "string" },
        url: { type: "string" },
        openInNewWindow: { type: "boolean" },
        contentType: { type: "string" },
        size: { type: "number" },
        createdAt: { type: "string" },
      },
      required: ["id", "subject", "title"],
    },
    annotations: {
      title: "Upload HTML learning material",
      readOnlyHint: false,
      // Always adds a new record; never changes or removes existing ones.
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)); // deterministic tools/list order

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

/** Version agreed by a legacy `initialize`; null until a legacy client initializes. */
let legacyVersion: string | null = null;

/** Requests the client cancelled; their replies are dropped. */
const cancelled = new Set<string>();
const idKey = (id: JsonRpcId) => `${typeof id}:${id}`;

function write(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function reply(id: JsonRpcId, result: unknown) {
  if (cancelled.delete(idKey(id))) return;
  write({ jsonrpc: "2.0", id, result });
}

function replyError(id: JsonRpcId | null, code: number, message: string, data?: unknown) {
  if (id !== null && cancelled.delete(idKey(id))) return;
  write({ jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

function sourceFrom(args: Record<string, unknown>): HtmlSource {
  return {
    filePath: optString(args, "filePath"),
    html: optString(args, "html"),
    filename: optString(args, "filename"),
  };
}

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  // Read per call so an edited .env.local or env takes effect without a restart
  // of the client, and a bad config is reported as a tool error, not a crash.
  const config = configFromEnv();

  if (name === "upload_html_diagram") {
    return uploadDiagram(config, {
      title: optString(args, "title") ?? "",
      toolKey: optString(args, "toolKey"),
      source: sourceFrom(args),
    });
  }
  return uploadMaterial(config, {
    title: optString(args, "title") ?? "",
    subject: optString(args, "subject") ?? "",
    audience: optString(args, "audience"),
    description: optString(args, "description"),
    source: sourceFrom(args),
  });
}

/** tools/call for both eras. Unknown tools and bad params are protocol errors; failures are tool results. */
async function toolsCall(params: Params) {
  const name = params.name;
  if (typeof name !== "string" || !TOOL_NAMES.has(name)) {
    throw new RpcError(ERR.invalidParams, `Unknown tool: ${String(name)}`);
  }
  const args = params.arguments ?? {};
  if (!isObject(args)) throw new RpcError(ERR.invalidParams, "arguments must be an object");

  try {
    const result = await callTool(name, args);
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      structuredContent: result,
    };
  } catch (err) {
    const text =
      err instanceof UploadError
        ? err.status
          ? `${err.message} (HTTP ${err.status})`
          : err.message
        : `Unexpected error: ${err instanceof Error ? err.message : String(err)}`;
    return { content: [{ type: "text", text }], isError: true };
  }
}

/** 2026-07-28: stateless, version and capabilities from this request's `_meta`. */
async function handleModern(method: string, params: Params, meta: Params): Promise<unknown> {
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
      result = {
        supportedVersions: MODERN_VERSIONS,
        capabilities: CAPABILITIES,
        instructions: INSTRUCTIONS,
        ...CACHE_HINTS,
      };
      break;
    case "tools/list":
      result = { tools: TOOLS, ...CACHE_HINTS };
      break;
    case "tools/call":
      result = await toolsCall(params);
      break;
    default:
      // Includes ping and logging/setLevel, removed in 2026-07-28.
      throw new RpcError(ERR.methodNotFound, `Method not found: ${method}`);
  }
  return { resultType: "complete", ...result, _meta: { [META_SERVER_INFO]: SERVER_INFO } };
}

/** Pre-2026 clients after `initialize`. */
async function handleLegacy(method: string, params: Params): Promise<unknown> {
  switch (method) {
    case "ping":
      return {};
    case "tools/list":
      return { tools: TOOLS };
    case "tools/call":
      return toolsCall(params);
    default:
      throw new RpcError(ERR.methodNotFound, `Method not found: ${method}`);
  }
}

function initialize(params: Params) {
  const requested = params.protocolVersion;
  // Answer with the requested version only if we implement it; otherwise offer
  // our latest legacy version and let the client decide.
  const version =
    typeof requested === "string" && LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0];
  legacyVersion = version;
  return {
    protocolVersion: version,
    capabilities: CAPABILITIES,
    serverInfo: SERVER_INFO,
    instructions: INSTRUCTIONS,
  };
}

async function dispatch(method: string, params: Params): Promise<unknown> {
  if (method === "initialize") return initialize(params);

  const meta = params._meta;
  if (isObject(meta) && META_PROTOCOL_VERSION in meta) {
    if (typeof meta[META_PROTOCOL_VERSION] !== "string") {
      throw new RpcError(ERR.invalidParams, `_meta ${META_PROTOCOL_VERSION} must be a string`);
    }
    return handleModern(method, params, meta);
  }
  if (legacyVersion) return handleLegacy(method, params);
  throw new RpcError(
    ERR.invalidParams,
    `Missing required _meta field ${META_PROTOCOL_VERSION}. Send it on every request ` +
      `(supported: ${MODERN_VERSIONS.join(", ")}), or call initialize first ` +
      `(supported: ${LEGACY_VERSIONS.join(", ")}).`,
  );
}

async function handleLine(line: string) {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    replyError(null, ERR.parse, "Parse error");
    return;
  }
  if (!isObject(msg)) {
    replyError(null, ERR.invalidRequest, "Invalid request");
    return;
  }

  const hasId = "id" in msg;
  const id = msg.id;
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string" || (hasId && typeof id !== "string" && typeof id !== "number")) {
    replyError(typeof id === "string" || typeof id === "number" ? id : null, ERR.invalidRequest, "Invalid request");
    return;
  }
  const params = msg.params === undefined ? {} : msg.params;

  if (!hasId) {
    // Notifications never get a reply. Remember cancellations so a late reply is dropped.
    if (msg.method === "notifications/cancelled" && isObject(params)) {
      const target = params.requestId;
      if (typeof target === "string" || typeof target === "number") cancelled.add(idKey(target));
    }
    return;
  }

  const requestId = id as JsonRpcId;
  if (!isObject(params)) {
    replyError(requestId, ERR.invalidParams, "params must be an object");
    return;
  }
  try {
    reply(requestId, await dispatch(msg.method, params));
  } catch (err) {
    if (err instanceof RpcError) {
      replyError(requestId, err.code, err.message, err.data);
    } else {
      console.error(`[${SERVER_INFO.name}]`, err);
      replyError(requestId, ERR.internal, "Internal error");
    }
  }
}

function main() {
  loadEnv();
  console.error(`[${SERVER_INFO.name}] ready on stdio`);

  const inFlight = new Set<Promise<void>>();
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const task: Promise<void> = handleLine(line)
      .catch((err) => console.error(`[${SERVER_INFO.name}]`, err))
      .finally(() => inFlight.delete(task));
    inFlight.add(task);
  });
  // stdin EOF is the client's shutdown signal: answer what is still running,
  // let stdout drain, then exit.
  rl.on("close", () => {
    void Promise.allSettled([...inFlight]).then(() => {
      process.stdout.write("", () => process.exit(0));
    });
  });
}

main();
