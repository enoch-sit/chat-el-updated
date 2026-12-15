/**
 * Subject-app tools over the stdio MCP server (scripts/mcp-html-upload.ts).
 * No test framework, no database, no AI: the server is spawned once per
 * fixture user with CHAT_EL_SESSION set to that user's id, and its HTTP calls
 * go to the in-memory fake of /api/custom-tools
 * (scripts/lib/fake-custom-tools-api.ts) on 127.0.0.1. Requests are sent one
 * at a time and each reply is awaited by id.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/test-mcp-html-apps-stdio.ts
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { createFakeCustomToolsApi, FAKE_USERS, startFakeCustomToolsServer, type FakeUserName } from "./lib/fake-custom-tools-api";
import { createCheck, runHtmlAppToolCases, toToolReply, type AppToolsTransport } from "./lib/html-apps-tool-cases";

const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "html-apps-stdio-test", version: "1.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

interface Session {
  request(method: string, params: Record<string, unknown>): Promise<any>;
  close(): Promise<number | null>;
}

function startSession(baseUrl: string, userId: string): Session {
  const tsx = path.resolve("node_modules/tsx/dist/cli.mjs");
  const child: ChildProcessWithoutNullStreams = spawn(process.execPath, [tsx, "scripts/mcp-html-upload.ts"], {
    env: {
      ...process.env,
      CHAT_EL_BASE_URL: baseUrl,
      CHAT_EL_SESSION: userId,
      CHAT_EL_ALLOW_REMOTE: "",
      NEXT_PUBLIC_BASE_PATH: "",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const waiting = new Map<number, (reply: any) => void>();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    if (!line.trim()) return;
    let reply: any;
    try {
      reply = JSON.parse(line);
    } catch {
      console.log(`  FAIL  stdout carries only JSON-RPC lines\n        ${line}`);
      return;
    }
    waiting.get(reply.id)?.(reply);
    waiting.delete(reply.id);
  });
  const exited = new Promise<number | null>((resolve) => child.on("close", resolve));
  let nextId = 1;
  return {
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`timeout waiting for ${method} (stderr: ${stderr})`));
        }, 30_000);
        waiting.set(id, (reply) => {
          clearTimeout(timer);
          resolve(reply);
        });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, _meta: META } }) + "\n");
      });
    },
    close() {
      child.stdin.end();
      return exited;
    },
  };
}

async function main() {
  const { check, failures } = createCheck();
  const api = createFakeCustomToolsApi();
  const fake = await startFakeCustomToolsServer(api);
  const sessions = new Map<FakeUserName, Session>();
  const session = (user: FakeUserName) => {
    let s = sessions.get(user);
    if (!s) {
      s = startSession(fake.url, FAKE_USERS[user].id);
      sessions.set(user, s);
    }
    return s;
  };
  const transport: AppToolsTransport = {
    local: true,
    async call(user, name, args) {
      return toToolReply(await session(user).request("tools/call", { name, arguments: args }));
    },
    async listTools(user) {
      const reply = await session(user).request("tools/list", {});
      return reply?.result?.tools ?? [];
    },
  };
  try {
    await runHtmlAppToolCases(transport, api, check);
  } catch (err) {
    check("cases ran to the end", false, err instanceof Error ? err.message : String(err));
  } finally {
    for (const [user, s] of sessions) {
      const code = await s.close();
      check(`${user} server exits 0 after stdin EOF`, code === 0, code);
    }
    await fake.close();
  }
  console.log(failures() === 0 ? "\nPASS" : `\nFAIL: ${failures()} check(s) failed`);
  process.exit(failures() === 0 ? 0 : 1);
}

void main();
