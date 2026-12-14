/**
 * Local MCP server (stdio) that uploads HTML pages through the same API routes
 * and role checks as the web UI. The upload logic is shared with the CLI in
 * scripts/lib/html-upload.ts; see that file for auth and server settings.
 *
 * Written against the MCP stdio transport directly (newline-delimited JSON-RPC
 * 2.0) because the project has no MCP SDK dependency. It implements only what a
 * tools-only server needs: initialize, ping, tools/list, tools/call.
 * stdout carries protocol messages only; diagnostics go to stderr.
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

const SERVER_INFO = { name: "chat-el-html-upload", version: "0.1.0" };
const DEFAULT_PROTOCOL = "2025-06-18";

type JsonRpcId = string | number | null;
interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

const sourceProps = {
  filePath: { type: "string", description: "Absolute path to a local .html or .htm file." },
  html: { type: "string", description: "The HTML itself. Use instead of filePath." },
  filename: { type: "string", description: "File name to store (optional)." },
};

const TOOLS = [
  {
    name: "upload_html_diagram",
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
  },
  {
    name: "upload_html_material",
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
  },
];

function write(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function reply(id: JsonRpcId, result: unknown) {
  write({ jsonrpc: "2.0", id, result });
}

function replyError(id: JsonRpcId, code: number, message: string) {
  write({ jsonrpc: "2.0", id, error: { code, message } });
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

async function callTool(name: string, args: Record<string, unknown>) {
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
  if (name === "upload_html_material") {
    return uploadMaterial(config, {
      title: optString(args, "title") ?? "",
      subject: optString(args, "subject") ?? "",
      audience: optString(args, "audience"),
      description: optString(args, "description"),
      source: sourceFrom(args),
    });
  }
  throw new UploadError(`Unknown tool: ${name}`);
}

async function handle(msg: JsonRpcRequest) {
  const id = msg.id ?? null;
  const isNotification = msg.id === undefined;

  switch (msg.method) {
    case "initialize": {
      const requested = msg.params?.protocolVersion;
      reply(id, {
        protocolVersion: typeof requested === "string" ? requested : DEFAULT_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
      return;
    }
    case "ping":
      reply(id, {});
      return;
    case "tools/list":
      reply(id, { tools: TOOLS });
      return;
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const result = await callTool(name, args);
        reply(id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
      } catch (err) {
        const text =
          err instanceof UploadError
            ? err.status
              ? `${err.message} (HTTP ${err.status})`
              : err.message
            : `Unexpected error: ${err instanceof Error ? err.message : String(err)}`;
        reply(id, { content: [{ type: "text", text }], isError: true });
      }
      return;
    }
    default:
      // Notifications (initialized, cancelled, ...) need no answer.
      if (!isNotification) replyError(id, -32601, `Method not found: ${msg.method}`);
  }
}

function main() {
  loadEnv();
  console.error(`[${SERVER_INFO.name}] ready on stdio`);

  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg: JsonRpcRequest;
    try {
      msg = JSON.parse(line) as JsonRpcRequest;
    } catch {
      replyError(null, -32700, "Parse error");
      return;
    }
    handle(msg).catch((err) => {
      console.error(`[${SERVER_INFO.name}]`, err);
      if (msg.id !== undefined) replyError(msg.id ?? null, -32603, "Internal error");
    });
  });
  rl.on("close", () => process.exit(0));
}

main();
