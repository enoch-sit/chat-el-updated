/**
 * Role-specific MCP tool sets (lib/mcp/tool-access.ts) on every transport.
 * No test framework, no database, no AI, no network beyond 127.0.0.1:
 *
 *   (a) the role map itself: every tool has an entry, exact set per role;
 *   (b) the remote handler (lib/mcp/http.ts) with an in-memory token store
 *       (admin, teacher, student and a revoked student token), the server
 *       built with roleFilterOptions as app/api/mcp/route.ts builds it, and
 *       backends over the in-memory fake that count every call;
 *   (c) the stdio server (scripts/mcp-html-upload.ts) in cookie mode against
 *       the fake on 127.0.0.1 with GET /api/auth/me enabled.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/test-mcp-roles.ts
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { ERR, META_CLIENT_CAPABILITIES, META_PROTOCOL_VERSION } from "../lib/mcp/protocol";
import { createMcpServer } from "../lib/mcp/server";
import { generateToken, verifyToken, type TokenRecord, type TokenStore } from "../lib/mcp/tokens";
import { createMcpHttpHandler, type AuthResult } from "../lib/mcp/http";
import { roleFilterOptions } from "../lib/mcp/role-filter";
import { TOOL_ROLES, isMcpRole, toolsForRole, type McpRole } from "../lib/mcp/tool-access";
import type { HtmlUploadBackend } from "../lib/mcp/tools/html-upload";
import { MCP_INSTRUCTIONS, mcpTools } from "../lib/mcp/tools/index";
import {
  createFakeCustomToolsApi,
  fakeHtmlAppsBackend,
  startFakeCustomToolsServer,
  FAKE_APP_IDS,
  FAKE_USERS,
} from "./lib/fake-custom-tools-api";
import { createCheck, type Check } from "./lib/html-apps-tool-cases";

const MODERN = "2026-07-28";
const LEGACY = "2025-11-25";
const META = {
  [META_PROTOCOL_VERSION]: MODERN,
  "io.modelcontextprotocol/clientInfo": { name: "mcp-roles-test", version: "1.0.0" },
  [META_CLIENT_CAPABILITIES]: {},
};
const DAY = 24 * 60 * 60 * 1000;

const READ = ["get_html_app", "list_html_app_subjects", "list_html_apps"];
const WRITE = [
  "create_html_app",
  "delete_html_app",
  "generate_html_app",
  "get_html_app_sharing",
  "share_html_app",
  "update_html_app",
];
const EXPECTED: Record<McpRole, string[]> = {
  admin: [...READ, ...WRITE, "assign_html_app", "get_html_app_assignments", "upload_html_material"].sort(),
  teacher: [...READ, ...WRITE, "upload_html_diagram"].sort(),
  student: [...READ].sort(),
};
const ROLES: McpRole[] = ["admin", "teacher", "student"];
const ALL_NAMES = mcpTools({}).map((t) => t.definition.name).sort();

const sameList = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
const names = (tools: any[] | undefined) => (tools ?? []).map((t: any) => t?.name);

// ---------------------------------------------------------------- (a) map

function mapCases(check: Check) {
  console.log("role map:");
  const missing = ALL_NAMES.filter((n) => !(n in TOOL_ROLES));
  check("every mcpTools({}) name has a TOOL_ROLES entry", missing.length === 0, missing);
  const extra = Object.keys(TOOL_ROLES).filter((n) => !ALL_NAMES.includes(n));
  check("TOOL_ROLES has no names outside mcpTools({})", extra.length === 0, extra);
  check("there are 13 tools", ALL_NAMES.length === 13, ALL_NAMES);
  for (const role of ROLES) {
    const got = [...toolsForRole(role)].sort();
    check(`${role}: exact tool set (${EXPECTED[role].length})`, sameList(got, EXPECTED[role]), got);
  }
  check("admin set has 12 tools, no upload_html_diagram", EXPECTED.admin.length === 12 && !toolsForRole("admin").has("upload_html_diagram"));
  check("teacher set has 10 tools", EXPECTED.teacher.length === 10);
  check("isMcpRole accepts the three roles only", ROLES.every(isMcpRole) && !isMcpRole("guest") && !isMcpRole(undefined) && !isMcpRole(""));
}

// ---------------------------------------------------------------- (b) HTTP

type HttpUser = "admin" | "teacher" | "student" | "revoked";

async function httpCases(check: Check) {
  console.log("remote handler (HTTP):");
  const records = new Map<string, TokenRecord>();
  const store: TokenStore = {
    async findByHash(hash) {
      return records.get(hash) ?? null;
    },
    async touch(id, now) {
      for (const r of records.values()) if (r.id === id) r.lastUsedAt = now;
    },
  };
  const owners: Record<HttpUser, string> = {
    admin: FAKE_USERS.admin.id,
    teacher: FAKE_USERS.teacher.id,
    student: FAKE_USERS.student.id,
    revoked: FAKE_USERS.student.id,
  };
  const tokens = new Map<HttpUser, string>();
  for (const name of Object.keys(owners) as HttpUser[]) {
    const { token, tokenHash } = generateToken();
    records.set(tokenHash, {
      id: `tok-${name}`,
      userId: owners[name],
      scopes: ["mcp"],
      expiresAt: new Date(Date.now() + 90 * DAY),
      revokedAt: name === "revoked" ? new Date(Date.now() - DAY) : null,
      lastUsedAt: null,
    });
    tokens.set(name, token);
  }
  const roleOf = new Map(Object.values(FAKE_USERS).map((u) => [u.id, u.viewer.role]));

  async function authenticate(bearer: string | null): Promise<AuthResult> {
    const v = await verifyToken(store, bearer, new Date());
    if (!v.ok) return { ok: false, status: 401, message: "Invalid, expired or revoked token" };
    const role = roleOf.get(v.record.userId);
    if (!isMcpRole(role)) return { ok: false, status: 403, message: "unknown role" };
    return { ok: true, principal: { userId: v.record.userId, tokenId: v.record.id, role } };
  }

  const api = createFakeCustomToolsApi();
  let uploadCalls = 0;
  const uploadBackend: HtmlUploadBackend = {
    async saveDiagram(input) {
      uploadCalls++;
      return { toolKey: "k", title: input.title, sharedWithStudents: false, updatedAt: new Date(0).toISOString() };
    },
    async addMaterial() {
      uploadCalls++;
      return {};
    },
  };
  const unexpected: unknown[] = [];

  const handler = createMcpHttpHandler({
    authenticate,
    makeContext: (p) => ({
      htmlUpload: uploadBackend,
      htmlApps: fakeHtmlAppsBackend(api, p.userId),
      role: p.role,
      allowedTools: async () => toolsForRole(p.role),
    }),
    server: createMcpServer({
      serverInfo: { name: "chat-el", version: "0.1.0" },
      instructions: MCP_INSTRUCTIONS,
      tools: mcpTools({}),
      exposeUnexpectedErrors: false,
      onUnexpectedError: (err) => unexpected.push(err),
      ...roleFilterOptions,
    }),
    allowedOrigins: () => [],
    requireHttps: () => false,
    maxBodyBytes: 1024 * 1024,
    log: { info: () => {}, warn: () => {}, error: () => {} },
  });

  let nextId = 1;
  async function post(
    user: HttpUser,
    method: string,
    params: Record<string, unknown>,
    era: "modern" | "legacy" = "modern",
  ): Promise<{ status: number; body: any }> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${tokens.get(user)}`,
      "MCP-Protocol-Version": era === "modern" ? MODERN : LEGACY,
    };
    if (era === "modern") {
      headers["Mcp-Method"] = method;
      if (method === "tools/call") headers["Mcp-Name"] = String(params.name);
    }
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: nextId++,
      method,
      params: era === "modern" ? { ...params, _meta: META } : params,
    });
    const res = await handler.POST(new Request("http://localhost/api/mcp", { method: "POST", headers, body }));
    const text = await res.text();
    try {
      return { status: res.status, body: JSON.parse(text) };
    } catch {
      return { status: res.status, body: text };
    }
  }
  const call = (user: HttpUser, name: string, args: Record<string, unknown> = {}) =>
    post(user, "tools/call", { name, arguments: args });

  for (const role of ROLES) {
    const modern = await post(role, "tools/list", {});
    const got = names(modern.body?.result?.tools);
    check(`modern tools/list as ${role} = exact set, sorted`, modern.status === 200 && sameList(got, EXPECTED[role]), got);
    check(
      `modern tools/list as ${role} has cacheScope private, same ttlMs`,
      modern.body?.result?.cacheScope === "private" && modern.body?.result?.ttlMs === 3_600_000,
      modern.body?.result,
    );
    const init = await post(role, "initialize", { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: "l", version: "1" } }, "legacy");
    check(`legacy initialize as ${role}`, init.body?.result?.protocolVersion === LEGACY, init.body);
    const legacy = await post(role, "tools/list", {}, "legacy");
    const legacyNames = names(legacy.body?.result?.tools);
    check(`legacy tools/list as ${role} = exact set, sorted`, legacy.status === 200 && sameList(legacyNames, EXPECTED[role]), legacyNames);
  }

  const discover = await post("student", "server/discover", {});
  check("server/discover keeps cacheScope public", discover.body?.result?.cacheScope === "public", discover.body?.result);

  const before = { fake: api.requests.length, upload: uploadCalls };
  const hidden: [string, Record<string, unknown>][] = [
    ["create_html_app", { subject: "math", title: "x", html: "<p>x</p>" }],
    ["assign_html_app", { id: FAKE_APP_IDS.math, assignments: [] }],
    [
      "upload_html_material",
      { title: "x", subject: "math", audience: "student", description: "", filename: "x.html", html: "<p>x</p>" },
    ],
  ];
  for (const [name, args] of hidden) {
    const r = await call("student", name, args);
    check(
      `student ${name} -> HTTP 200, -32003 with data.role student`,
      r.status === 200 &&
        r.body?.error?.code === ERR.forbidden &&
        r.body?.error?.data?.role === "student" &&
        r.body?.error?.data?.tool === name &&
        String(r.body?.error?.message).includes(`Tool not available for your account (role: student): ${name}`),
      r,
    );
  }
  const legacyHidden = await post("student", "tools/call", { name: "create_html_app", arguments: {} }, "legacy");
  check("legacy student create_html_app -> -32003", legacyHidden.body?.error?.code === ERR.forbidden, legacyHidden.body);
  check(
    "refused calls reached no backend",
    api.requests.length === before.fake && uploadCalls === before.upload,
    { fake: api.requests.slice(before.fake), uploadCalls },
  );

  const teacherAssign = await call("teacher", "assign_html_app", { id: FAKE_APP_IDS.math, assignments: [] });
  check(
    "teacher assign_html_app -> -32003 with data.role teacher",
    teacherAssign.body?.error?.code === ERR.forbidden && teacherAssign.body?.error?.data?.role === "teacher",
    teacherAssign.body,
  );
  const adminDiagram = await call("admin", "upload_html_diagram", { title: "x", html: "<p>x</p>" });
  check("admin upload_html_diagram -> -32003", adminDiagram.body?.error?.code === ERR.forbidden, adminDiagram.body);

  const listed = await call("student", "list_html_apps", { subject: "math" });
  const items: any[] = listed.body?.result?.structuredContent?.items ?? [];
  check(
    "student list_html_apps math succeeds with shared/assigned sources",
    listed.body?.result?.isError !== true &&
      items.some((a) => a.id === FAKE_APP_IDS.math) &&
      items.every((a) => a.source === "shared" || a.source === "assigned"),
    listed.body,
  );
  const got = await call("student", "get_html_app", { id: FAKE_APP_IDS.math });
  check("student get_html_app on the shared math app succeeds", got.body?.result?.isError !== true && typeof got.body?.result?.structuredContent?.item?.html === "string", got.body);

  const unknown = await call("student", "unknown_tool");
  check("unknown_tool -> -32602 Unknown tool", unknown.body?.error?.code === ERR.invalidParams && String(unknown.body?.error?.message).startsWith("Unknown tool"), unknown.body);

  const revoked = await post("revoked", "tools/list", {});
  check("revoked student token -> HTTP 401", revoked.status === 401, revoked);

  check("no unexpected tool errors (HTTP)", unexpected.length === 0, unexpected.map(String));
}

// ---------------------------------------------------------------- (c) stdio cookie mode

interface Session {
  request(method: string, params: Record<string, unknown>): Promise<any>;
  close(): Promise<number | null>;
}

function startSession(baseUrl: string, session: string): Session {
  const tsx = path.resolve("node_modules/tsx/dist/cli.mjs");
  const child: ChildProcessWithoutNullStreams = spawn(process.execPath, [tsx, "scripts/mcp-html-upload.ts"], {
    env: {
      ...process.env,
      CHAT_EL_BASE_URL: baseUrl,
      CHAT_EL_SESSION: session,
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

async function stdioCases(check: Check) {
  console.log("stdio server (cookie mode):");
  const api = createFakeCustomToolsApi();
  const fake = await startFakeCustomToolsServer(api, { authMe: true });
  const sessions: [string, Session][] = [];
  const open = (label: string, session: string) => {
    const s = startSession(fake.url, session);
    sessions.push([label, s]);
    return s;
  };
  try {
    for (const role of ROLES) {
      const s = open(role, FAKE_USERS[role].id);
      const list = await s.request("tools/list", {});
      const got = names(list?.result?.tools);
      check(`stdio tools/list as ${role} = exact set`, sameList(got, EXPECTED[role]), got);
      if (role === "teacher") {
        const create = (list?.result?.tools ?? []).find((t: any) => t.name === "create_html_app");
        check("stdio create_html_app schema has filePath", Boolean(create?.inputSchema?.properties?.filePath), create);
      }
      if (role === "student") {
        const before = api.requests.length;
        const r = await s.request("tools/call", { name: "create_html_app", arguments: { subject: "math", title: "x", html: "<p>x</p>" } });
        check("stdio student create_html_app -> -32003", r?.error?.code === ERR.forbidden, r);
        check("stdio refusal reached no custom-tools route", api.requests.length === before, api.requests.slice(before));
        const listed = await s.request("tools/call", { name: "list_html_apps", arguments: { subject: "math" } });
        check("stdio student list_html_apps math succeeds", listed?.result?.isError !== true, listed);
      }
    }
    const unknown = open("unknown session", "0".repeat(24));
    const list = await unknown.request("tools/list", {});
    const got = names(list?.result?.tools);
    check("stdio with an unknown session lists all 13 tools", sameList(got, ALL_NAMES), got);
  } finally {
    for (const [label, s] of sessions) {
      const code = await s.close();
      check(`${label} stdio server exits 0 after stdin EOF`, code === 0, code);
    }
    await fake.close();
  }
}

async function main() {
  const { check, failures } = createCheck();
  try {
    mapCases(check);
    await httpCases(check);
    await stdioCases(check);
  } catch (err) {
    check("cases ran to the end", false, err instanceof Error ? err.stack ?? err.message : String(err));
  }
  console.log(failures() === 0 ? "\nPASS" : `\nFAIL: ${failures()} check(s) failed`);
  process.exit(failures() === 0 ? 0 : 1);
}

void main();
