/**
 * Subject-app tools over the remote MCP handler (lib/mcp/http.ts). No test
 * framework, no network, no database, no AI: the real handler with an
 * in-memory token store (one token per fixture user, real verifyToken), the
 * shared tool layer without readLocalFile (as app/api/mcp/route.ts builds it),
 * and an app backend over the in-memory fake of /api/custom-tools
 * (scripts/lib/fake-custom-tools-api.ts) acting as the token owner.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/test-mcp-html-apps-http.ts
 */

import { META_CLIENT_CAPABILITIES, META_PROTOCOL_VERSION } from "../lib/mcp/protocol";
import { createMcpServer } from "../lib/mcp/server";
import { generateToken, verifyToken, type TokenRecord, type TokenStore } from "../lib/mcp/tokens";
import { createMcpHttpHandler, type AuthResult } from "../lib/mcp/http";
import type { HtmlUploadBackend } from "../lib/mcp/tools/html-upload";
import { MCP_INSTRUCTIONS, mcpTools } from "../lib/mcp/tools/index";
import { createFakeCustomToolsApi, fakeHtmlAppsBackend, FAKE_USERS, type FakeUserName } from "./lib/fake-custom-tools-api";
import { createCheck, runHtmlAppToolCases, toToolReply, type AppToolsTransport } from "./lib/html-apps-tool-cases";

const MODERN = "2026-07-28";
const META = {
  [META_PROTOCOL_VERSION]: MODERN,
  "io.modelcontextprotocol/clientInfo": { name: "html-apps-http-test", version: "1.0.0" },
  [META_CLIENT_CAPABILITIES]: {},
};
const DAY = 24 * 60 * 60 * 1000;

const records = new Map<string, TokenRecord>();
const store: TokenStore = {
  async findByHash(hash) {
    return records.get(hash) ?? null;
  },
  async touch(id, now) {
    for (const r of records.values()) if (r.id === id) r.lastUsedAt = now;
  },
};

// Students are refused by MCP authentication itself, so they get no token.
const tokenUsers = (Object.keys(FAKE_USERS) as FakeUserName[]).filter((u) => FAKE_USERS[u].viewer.role !== "student");
const tokens = new Map<FakeUserName, string>();
for (const name of tokenUsers) {
  const { token, tokenHash } = generateToken();
  records.set(tokenHash, {
    id: `tok-${name}`,
    userId: FAKE_USERS[name].id,
    scopes: ["mcp"],
    expiresAt: new Date(Date.now() + 90 * DAY),
    revokedAt: null,
    lastUsedAt: null,
  });
  tokens.set(name, token);
}
const roleOf = new Map(Object.values(FAKE_USERS).map((u) => [u.id, u.viewer.role]));

async function authenticate(bearer: string | null): Promise<AuthResult> {
  const v = await verifyToken(store, bearer, new Date());
  if (!v.ok) return { ok: false, status: 401, message: "Invalid, expired or revoked token" };
  const role = roleOf.get(v.record.userId);
  if (role !== "admin" && role !== "teacher") return { ok: false, status: 403, message: "MCP access is limited to teachers and admins" };
  return { ok: true, principal: { userId: v.record.userId, tokenId: v.record.id, role } };
}

const uploadUnused: HtmlUploadBackend = {
  async saveDiagram() {
    throw new Error("upload backend must not be called in this test");
  },
  async addMaterial() {
    throw new Error("upload backend must not be called in this test");
  },
};

const api = createFakeCustomToolsApi();
const unexpected: unknown[] = [];

const handler = createMcpHttpHandler({
  authenticate,
  makeContext: (p) => ({ htmlUpload: uploadUnused, htmlApps: fakeHtmlAppsBackend(api, p.userId) }),
  server: createMcpServer({
    serverInfo: { name: "chat-el", version: "0.1.0" },
    instructions: MCP_INSTRUCTIONS,
    tools: mcpTools({}),
    exposeUnexpectedErrors: false,
    onUnexpectedError: (err) => unexpected.push(err),
  }),
  allowedOrigins: () => [],
  requireHttps: () => false,
  maxBodyBytes: 1024 * 1024,
  log: { info: () => {}, warn: () => {}, error: () => {} },
});

let nextId = 1;
async function post(user: FakeUserName, method: string, params: Record<string, unknown>): Promise<any> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${tokens.get(user)}`,
    "MCP-Protocol-Version": MODERN,
    "Mcp-Method": method,
  };
  if (method === "tools/call") headers["Mcp-Name"] = String(params.name);
  const body = JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params: { ...params, _meta: META } });
  const res = await handler.POST(new Request("http://localhost/api/mcp", { method: "POST", headers, body }));
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { status: res.status, text };
  }
}

async function main() {
  const { check, failures } = createCheck();
  const transport: AppToolsTransport = {
    local: false,
    async call(user, name, args) {
      return toToolReply(await post(user, "tools/call", { name, arguments: args }));
    },
    async listTools(user) {
      const reply = await post(user, "tools/list", {});
      return reply?.result?.tools ?? [];
    },
  };
  try {
    await runHtmlAppToolCases(transport, api, check);
  } catch (err) {
    check("cases ran to the end", false, err instanceof Error ? err.message : String(err));
  }
  check("no unexpected tool errors", unexpected.length === 0, unexpected.map(String));
  console.log(failures() === 0 ? "\nPASS" : `\nFAIL: ${failures()} check(s) failed`);
  process.exit(failures() === 0 ? 0 : 1);
}

void main();
