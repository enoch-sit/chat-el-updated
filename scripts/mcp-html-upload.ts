/**
 * Local MCP server (stdio) that uploads HTML pages and manages subject HTML
 * apps (老師自訂工具) through the same API routes and role checks as the web UI.
 *
 * Tools: upload_html_diagram, upload_html_material, and the app tools
 * list_html_app_subjects, list_html_apps, get_html_app, create_html_app,
 * generate_html_app, update_html_app, delete_html_app, get_html_app_sharing,
 * share_html_app, get_html_app_assignments, assign_html_app. The app tools call
 * /api/custom-tools/** with the user's cookie (scripts/lib/html-apps.ts), so
 * the server decides access per account. tools/list shows only the tools of
 * the account's role (lib/mcp/tool-access.ts), read from GET /api/auth/me.
 *
 * The upload logic is shared with the CLI in scripts/lib/html-upload.ts; see
 * that file for auth and server settings.
 * For the remote endpoint (/api/mcp with access tokens) see docs/mcp-remote.md.
 *
 * Written against the MCP stdio transport directly (newline-delimited JSON-RPC
 * 2.0) because the project has no MCP SDK dependency, and the stable SDK
 * (1.32.x) stops at protocol 2025-11-25. This server is "dual-era": protocol
 * 2026-07-28 (per-request `_meta`, no handshake) and the legacy `initialize`
 * handshake (2024-11-05 .. 2025-11-25). The protocol handling lives in
 * lib/mcp/server.ts and the tool definitions in lib/mcp/tools/ (index.ts),
 * shared with the remote Streamable HTTP endpoint. This file only does stdio
 * framing, cancellation and the HTTP-client backend.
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
import { ERR, isObject, type JsonRpcId } from "../lib/mcp/protocol";
import { createMcpServer, type LegacyState } from "../lib/mcp/server";
import { appsBackend } from "../lib/mcp/tools/html-apps";
import type { McpToolContext } from "../lib/mcp/tools/html-upload";
import { MCP_INSTRUCTIONS, mcpTools } from "../lib/mcp/tools/index";
import { roleFilterOptions } from "../lib/mcp/role-filter";
import { toolsForRole, type McpRole } from "../lib/mcp/tool-access";
import { fetchApiCaller, fetchRole } from "./lib/html-apps";
import { loadEnv } from "./lib/load-env";
import { configFromEnv, loadHtml, postDiagram, postMaterial } from "./lib/html-upload";

const SERVER_NAME = "chat-el-html-upload";

const server = createMcpServer<McpToolContext>({
  serverInfo: { name: SERVER_NAME, version: "0.2.0" },
  instructions: MCP_INSTRUCTIONS,
  tools: mcpTools({
    // Only .html/.htm files are read (loadHtml), so a client cannot be talked
    // into uploading .env or a key file as a "page".
    readLocalFile: (filePath) => {
      const loaded = loadHtml({ filePath });
      return { bytes: loaded.bytes, filename: loaded.filename };
    },
  }),
  exposeUnexpectedErrors: true,
  onUnexpectedError: (err) => console.error(`[${SERVER_NAME}]`, err),
  ...roleFilterOptions,
});

// configFromEnv() is read per call so an edited .env.local or env takes effect
// without restarting the client, and a bad config is reported as a tool error.
const context: McpToolContext = {
  htmlUpload: {
    saveDiagram: (input) => postDiagram(configFromEnv(), input),
    addMaterial: (input) => postMaterial(configFromEnv(), input),
  },
  htmlApps: appsBackend((call) => fetchApiCaller(configFromEnv())(call)),
  // Role from GET /api/auth/me on every tools/list and tools/call (no cache, so
  // a role change applies at once). On failure all tools are listed; the web
  // API still checks the role on every call.
  allowedTools: async () => {
    let role: McpRole | null = null;
    try {
      role = await fetchRole(configFromEnv());
    } catch {
      role = null;
    }
    if (!role) {
      console.error(`[${SERVER_NAME}] role lookup failed; listing all tools (the server still checks every call)`);
      return null;
    }
    return toolsForRole(role);
  },
};

/** One process, one client: the legacy handshake state lives for the whole process. */
const legacy: LegacyState = { version: null };

/** Requests the client cancelled; their replies are dropped. */
const cancelled = new Set<string>();
const idKey = (id: JsonRpcId) => `${typeof id}:${id}`;

function write(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

async function handleLine(line: string) {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    write({ jsonrpc: "2.0", id: null, error: { code: ERR.parse, message: "Parse error" } });
    return;
  }

  // Remember cancellations so a late reply is dropped.
  if (isObject(msg) && !("id" in msg) && msg.method === "notifications/cancelled" && isObject(msg.params)) {
    const target = msg.params.requestId;
    if (typeof target === "string" || typeof target === "number") cancelled.add(idKey(target));
  }

  const response = await server.handleMessage(msg, context, legacy);
  if (!response) return;
  if (response.id !== null && cancelled.delete(idKey(response.id))) return;
  write(response);
}

function main() {
  loadEnv();
  console.error(`[${SERVER_NAME}] ready on stdio`);

  const inFlight = new Set<Promise<void>>();
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const task: Promise<void> = handleLine(line)
      .catch((err) => console.error(`[${SERVER_NAME}]`, err))
      .finally(() => inFlight.delete(task));
    inFlight.add(task);
  });
  // stdin EOF is the client's shutdown signal: answer what is still running,
  // let stdout drain, then exit.
  rl.on("close", () => {
    void Promise.allSettled([...inFlight]).then(() => {
      // Let the event loop drain instead of calling process.exit() at once: on
      // Windows, exiting while fetch sockets are still closing aborts Node
      // (UV_HANDLE_CLOSING assertion). The unref'd timer forces the exit if
      // something keeps the loop alive.
      process.stdout.write("", () => {
        process.exitCode = 0;
        setTimeout(() => process.exit(0), 2000).unref();
      });
    });
  });
}

main();
