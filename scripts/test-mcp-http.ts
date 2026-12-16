/**
 * Automated test for the remote MCP endpoint's handler (lib/mcp/http.ts). No
 * test framework, no network, no database: it builds the real handler with an
 * in-memory token store, the real verifyToken, the shared tool layer and a
 * mock upload backend, then drives POST/GET/DELETE with Request objects.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/test-mcp-http.ts
 */

import { ERR, META_CLIENT_CAPABILITIES, META_PROTOCOL_VERSION, ToolError } from "../lib/mcp/protocol";
import { createMcpServer } from "../lib/mcp/server";
import {
  TOKEN_PATTERN,
  generateToken,
  hashToken,
  parseBearer,
  verifyToken,
  type TokenRecord,
  type TokenStore,
} from "../lib/mcp/tokens";
import { createMcpHttpHandler, type AuthResult } from "../lib/mcp/http";
import type { HtmlUploadBackend } from "../lib/mcp/tools/html-upload";
import type { HtmlAppsBackend } from "../lib/mcp/tools/html-apps";
import { MCP_INSTRUCTIONS, mcpTools } from "../lib/mcp/tools/index";

const MODERN = "2026-07-28";
const META = {
  [META_PROTOCOL_VERSION]: MODERN,
  "io.modelcontextprotocol/clientInfo": { name: "http-test", version: "1.0.0" },
  [META_CLIENT_CAPABILITIES]: {},
};
const URL_ = "http://localhost/api/mcp";
const DAY = 24 * 60 * 60 * 1000;

let failures = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  if (ok) {
    console.log(`  ok    ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail === undefined ? "" : `\n        ${JSON.stringify(detail)}`}`);
  }
}

// ---------------------------------------------------------------- fixtures

const records = new Map<string, TokenRecord>();
let lookups = 0;
let touches = 0;
const store: TokenStore = {
  async findByHash(hash) {
    lookups++;
    return records.get(hash) ?? null;
  },
  async touch(id, now) {
    touches++;
    for (const r of records.values()) if (r.id === id) r.lastUsedAt = now;
  },
};

function seed(id: string, overrides: Partial<TokenRecord> = {}): string {
  const { token, tokenHash } = generateToken();
  records.set(tokenHash, {
    id,
    userId: "teacher-1",
    scopes: ["mcp"],
    expiresAt: new Date(Date.now() + 90 * DAY),
    revokedAt: null,
    lastUsedAt: null,
    ...overrides,
  });
  return token;
}

const activeToken = seed("tok-active");
const revokedToken = seed("tok-revoked", { revokedAt: new Date(Date.now() - DAY) });
const expiredToken = seed("tok-expired", { expiresAt: new Date(Date.now() - 1000) });
const unknownToken = generateToken().token;
const allTokens = [activeToken, revokedToken, expiredToken, unknownToken];

async function authenticate(bearer: string | null): Promise<AuthResult> {
  const v = await verifyToken(store, bearer, new Date());
  if (!v.ok) {
    return { ok: false, status: 401, message: v.reason === "missing" ? "Missing bearer token" : "Invalid, expired or revoked token" };
  }
  return { ok: true, principal: { userId: v.record.userId, tokenId: v.record.id, role: "teacher" } };
}

let backendMode: "ok" | "toolError" | "error" = "ok";
const backendCalls: { method: string; input: Record<string, unknown> }[] = [];
const DIAGRAM_RESULT = { toolKey: "tk-1", title: "Hello", sharedWithStudents: false, updatedAt: "2026-01-01T00:00:00.000Z" };
function maybeFail() {
  if (backendMode === "toolError") throw new ToolError("x", 403);
  if (backendMode === "error") throw new Error("db secret detail");
}
const backend: HtmlUploadBackend = {
  async saveDiagram(input) {
    backendCalls.push({ method: "saveDiagram", input });
    maybeFail();
    return { ...DIAGRAM_RESULT, title: input.title };
  },
  async addMaterial(input) {
    backendCalls.push({ method: "addMaterial", input });
    maybeFail();
    return { id: "m-1", subject: input.subject, title: input.title };
  },
};

/** The app tools are covered by scripts/test-mcp-html-apps-http.ts; here they must never be reached. */
const unusedApps = new Proxy({} as HtmlAppsBackend, {
  get: (_target, prop) => () => {
    throw new Error(`htmlApps.${String(prop)} must not be called in this test`);
  },
});

const ALL_TOOL_NAMES = [
  "assign_html_app",
  "create_html_app",
  "delete_html_app",
  "generate_html_app",
  "get_html_app",
  "get_html_app_assignments",
  "get_html_app_sharing",
  "list_html_app_subjects",
  "list_html_apps",
  "share_html_app",
  "update_html_app",
  "upload_html_diagram",
  "upload_html_material",
];

const logs: string[] = [];
const unexpected: unknown[] = [];
let httpsRequired = false;

const handler = createMcpHttpHandler({
  authenticate,
  makeContext: () => ({ htmlUpload: backend, htmlApps: unusedApps }),
  server: createMcpServer({
    serverInfo: { name: "chat-el", version: "0.1.0" },
    instructions: MCP_INSTRUCTIONS,
    tools: mcpTools({}),
    exposeUnexpectedErrors: false,
    onUnexpectedError: (err) => unexpected.push(err),
  }),
  allowedOrigins: () => ["https://allowed.example"],
  requireHttps: () => httpsRequired,
  maxBodyBytes: 64 * 1024,
  log: {
    info: (m) => logs.push(m),
    warn: (m) => logs.push(m),
    error: (m, e) => logs.push(`${m} ${e instanceof Error ? e.message : String(e)}`),
  },
});

// ---------------------------------------------------------------- helpers

interface Sent {
  status: number;
  headers: Headers;
  text: string;
  body: any;
}
const allResponses: Sent[] = [];

async function finish(res: Response): Promise<Sent> {
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const sent = { status: res.status, headers: res.headers, text, body };
  allResponses.push(sent);
  return sent;
}

interface PostOptions {
  token?: string | null;
  authorization?: string;
  headers?: Record<string, string>;
  raw?: string;
}

async function post(message: unknown, o: PostOptions = {}): Promise<Sent> {
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json, text/event-stream" });
  const token = o.token === undefined ? activeToken : o.token;
  if (o.authorization !== undefined) headers.set("Authorization", o.authorization);
  else if (token !== null) headers.set("Authorization", `Bearer ${token}`);
  for (const [k, v] of Object.entries(o.headers ?? {})) headers.set(k, v);
  const body = o.raw ?? JSON.stringify(message);
  return finish(await handler.POST(new Request(URL_, { method: "POST", headers, body })));
}

const rpc = (id: string | number, method: string, params?: unknown) =>
  params === undefined ? { jsonrpc: "2.0", id, method } : { jsonrpc: "2.0", id, method, params };

function modernHeaders(method: string, name?: string, version = MODERN): Record<string, string> {
  const h: Record<string, string> = { "MCP-Protocol-Version": version, "Mcp-Method": method };
  if (name !== undefined) h["Mcp-Name"] = name;
  return h;
}

async function modern(id: string, method: string, params: Record<string, unknown> = {}, o: PostOptions = {}) {
  const name = method === "tools/call" ? String(params.name) : undefined;
  return post(rpc(id, method, { ...params, _meta: META }), { ...o, headers: { ...modernHeaders(method, name), ...o.headers } });
}

const callDiagram = (args: Record<string, unknown>) =>
  modern("call", "tools/call", { name: "upload_html_diagram", arguments: args });

const b64 = (s: string) => `=?base64?${Buffer.from(s, "utf8").toString("base64")}?=`;
const firstText = (s: Sent): string => s.body?.result?.content?.[0]?.text ?? "";

// ---------------------------------------------------------------- cases

async function authCases() {
  console.log("authentication:");
  const before = backendCalls.length;
  const none = await post(rpc(1, "tools/list", { _meta: META }), { token: null, headers: modernHeaders("tools/list") });
  check("no Authorization -> 401", none.status === 401, none.status);
  check("401 error code -32001", none.body?.error?.code === ERR.unauthorized, none.body);
  check("401 WWW-Authenticate Bearer realm, no error param", none.headers.get("www-authenticate") === 'Bearer realm="chat-el-mcp"', none.headers.get("www-authenticate"));

  const unauthBadJson = await post(null, { token: null, raw: "not json" });
  check("auth runs before the body is parsed", unauthBadJson.status === 401, unauthBadJson.status);

  for (const [label, authorization] of [
    ["malformed token", "Bearer nope"],
    ["unknown token", `Bearer ${unknownToken}`],
    ["wrong scheme", `Basic ${activeToken}`],
    ["revoked token", `Bearer ${revokedToken}`],
    ["expired token", `Bearer ${expiredToken}`],
  ] as const) {
    const r = await post(rpc(1, "tools/list", { _meta: META }), { authorization, headers: modernHeaders("tools/list") });
    check(`${label} -> 401`, r.status === 401, r.status);
    check(`${label} -> WWW-Authenticate error="invalid_token"`, /error="invalid_token"/.test(r.headers.get("www-authenticate") ?? ""), r.headers.get("www-authenticate"));
  }
  check("rejected requests never reach the backend", backendCalls.length === before, backendCalls.length - before);
}

async function modernCases() {
  console.log(`valid token, ${MODERN}:`);
  const d = await modern("discover", "server/discover");
  const dr = d.body?.result;
  check("server/discover -> 200", d.status === 200, d.status);
  check("server/discover resultType complete", dr?.resultType === "complete", dr);
  check("server/discover supportedVersions includes 2026-07-28", Array.isArray(dr?.supportedVersions) && dr.supportedVersions.includes(MODERN), dr);
  check("server/discover ttlMs and cacheScope", Number.isInteger(dr?.ttlMs) && dr?.cacheScope === "public", dr);
  check("server/discover _meta serverInfo", dr?._meta?.["io.modelcontextprotocol/serverInfo"]?.name === "chat-el", dr?._meta);
  check("JSON response Content-Type", (d.headers.get("content-type") ?? "").includes("application/json"));

  const l = await modern("list", "tools/list");
  const tools: any[] = l.body?.result?.tools ?? [];
  const names = tools.map((t) => t.name);
  check("tools/list -> all 13 tools sorted", JSON.stringify(names) === JSON.stringify(ALL_TOOL_NAMES), names);
  check("tools/list has cache hints", l.body?.result?.ttlMs === 3_600_000 && l.body?.result?.cacheScope === "public", l.body?.result);
  check("remote schemas have no filePath", tools.every((t) => !("filePath" in (t.inputSchema?.properties ?? {}))), tools.map((t) => Object.keys(t.inputSchema?.properties ?? {})));
  check("remote descriptions do not mention filePath", tools.every((t) => !/filePath/.test(JSON.stringify(t))));
  check("tools have annotations and outputSchema", tools.every((t) => typeof t.annotations === "object" && t.outputSchema?.type === "object"));

  const before = backendCalls.length;
  const c = await callDiagram({ title: "  Hello  ", html: "<p>x</p>" });
  check("tools/call -> 200", c.status === 200, c.status);
  check("tools/call resultType complete", c.body?.result?.resultType === "complete", c.body);
  check("tools/call structuredContent from backend", JSON.stringify(c.body?.result?.structuredContent) === JSON.stringify(DIAGRAM_RESULT), c.body?.result);
  check("backend called once with trimmed title", backendCalls.length === before + 1 && backendCalls[before]?.input.title === "Hello", backendCalls.slice(before));

  const m = await modern("mat", "tools/call", {
    name: "upload_html_material",
    arguments: { title: "Mat", subject: "math", html: "<p>m</p>", filename: "../../etc/page" },
  });
  const mi = backendCalls[backendCalls.length - 1]?.input;
  check("material call succeeds", m.body?.result?.structuredContent?.id === "m-1", m.body);
  check("material defaults: audience both, filename basename + .html", mi?.audience === "both" && mi?.filename === "page.html" && mi?.description === "", mi);

  const b64ok = await post(rpc("b64", "tools/call", { name: "upload_html_diagram", arguments: { title: "t", html: "<p>x</p>" }, _meta: META }), {
    headers: modernHeaders("tools/call", b64("upload_html_diagram")),
  });
  check("Base64-sentinel Mcp-Name that matches -> accepted", b64ok.status === 200 && b64ok.body?.result?.isError !== true, b64ok.body);

  const mismatchCases: [string, Record<string, string>, unknown][] = [
    ["missing MCP-Protocol-Version", { "Mcp-Method": "tools/list" }, rpc("h1", "tools/list", { _meta: META })],
    ["header version != body version", modernHeaders("tools/list"), rpc("h2", "tools/list", { _meta: { ...META, [META_PROTOCOL_VERSION]: "2099-01-01" } })],
    ["Mcp-Method != method", modernHeaders("server/discover"), rpc("h3", "tools/list", { _meta: META })],
    ["missing Mcp-Method", { "MCP-Protocol-Version": MODERN }, rpc("h4", "tools/list", { _meta: META })],
    ["missing Mcp-Name on tools/call", modernHeaders("tools/call"), rpc("h5", "tools/call", { name: "upload_html_diagram", arguments: {}, _meta: META })],
    ["Mcp-Name != params.name", modernHeaders("tools/call", "upload_html_material"), rpc("h6", "tools/call", { name: "upload_html_diagram", arguments: {}, _meta: META })],
    ["Base64 Mcp-Name decoding to another name", modernHeaders("tools/call", b64("upload_html_material")), rpc("h7", "tools/call", { name: "upload_html_diagram", arguments: {}, _meta: META })],
    ["malformed Base64 Mcp-Name", modernHeaders("tools/call", "=?base64?abc?="), rpc("h8", "tools/call", { name: "upload_html_diagram", arguments: {}, _meta: META })],
  ];
  const callsBefore = backendCalls.length;
  for (const [label, headers, msg] of mismatchCases) {
    const r = await post(msg, { headers });
    check(`${label} -> 400 -32020`, r.status === 400 && r.body?.error?.code === ERR.headerMismatch, { status: r.status, body: r.body });
  }
  check("header mismatches never reach the backend", backendCalls.length === callsBefore);

  const unsupported = await post(rpc("v", "server/discover", { _meta: { ...META, [META_PROTOCOL_VERSION]: "2099-01-01" } }), {
    headers: modernHeaders("server/discover", undefined, "2099-01-01"),
  });
  check("unsupported modern version -> 400 -32022", unsupported.status === 400 && unsupported.body?.error?.code === ERR.unsupportedProtocolVersion, unsupported.body);
  check("-32022 data.supported lists 2026-07-28", Array.isArray(unsupported.body?.error?.data?.supported) && unsupported.body.error.data.supported.includes(MODERN), unsupported.body);

  const ping = await modern("ping", "ping");
  check("modern ping -> 404 -32601", ping.status === 404 && ping.body?.error?.code === ERR.methodNotFound, { status: ping.status, body: ping.body });

  const noCaps = await post(rpc("nc", "tools/list", { _meta: { [META_PROTOCOL_VERSION]: MODERN } }), { headers: modernHeaders("tools/list") });
  check("missing clientCapabilities -> -32602", noCaps.body?.error?.code === ERR.invalidParams, noCaps.body);

  const unknownTool = await modern("ut", "tools/call", { name: "nope", arguments: {} });
  check("unknown tool -> -32602", unknownTool.body?.error?.code === ERR.invalidParams, unknownTool.body);
}

async function legacyCases() {
  console.log("legacy client (initialize):");
  const init = await post(rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "legacy", version: "1" } }));
  check("initialize -> 200 with protocolVersion 2025-06-18", init.status === 200 && init.body?.result?.protocolVersion === "2025-06-18", init.body);
  check("initialize returns serverInfo and tools capability", typeof init.body?.result?.serverInfo?.name === "string" && typeof init.body?.result?.capabilities?.tools === "object", init.body);
  check("initialize sets no Mcp-Session-Id", init.headers.get("mcp-session-id") === null);

  const hv = { "MCP-Protocol-Version": "2025-06-18" };
  const notif = await post({ jsonrpc: "2.0", method: "notifications/initialized" }, { headers: hv });
  check("notifications/initialized -> 202 with empty body", notif.status === 202 && notif.text === "", { status: notif.status, text: notif.text });

  const list = await post(rpc(2, "tools/list"), { headers: hv });
  check("legacy tools/list (header, no _meta) -> all 13 tools", list.status === 200 && JSON.stringify(list.body?.result?.tools?.map((t: any) => t.name)) === JSON.stringify(ALL_TOOL_NAMES), list.body);
  check("legacy results carry no resultType", list.body?.result && !("resultType" in list.body.result));

  const ping = await post(rpc(3, "ping"), { headers: hv });
  check("legacy ping -> {}", ping.status === 200 && JSON.stringify(ping.body?.result) === "{}", ping.body);

  const call = await post(rpc(4, "tools/call", { name: "upload_html_diagram", arguments: { title: "Legacy", html: "<p>l</p>" } }), { headers: hv });
  check("legacy tools/call -> result", call.status === 200 && call.body?.result?.structuredContent?.title === "Legacy", call.body);

  const legacyErr = await post(rpc(5, "tools/call", { name: "upload_html_diagram", arguments: { title: "", html: "<p>l</p>" } }), { headers: hv });
  check("legacy tool validation failure -> 200 isError", legacyErr.status === 200 && legacyErr.body?.result?.isError === true && firstText(legacyErr) === "A title is required.", legacyErr.body);

  const legacyUnknown = await post(rpc(6, "nope/method"), { headers: hv });
  check("legacy unknown method -> 200 with -32601", legacyUnknown.status === 200 && legacyUnknown.body?.error?.code === ERR.methodNotFound, legacyUnknown);

  const noHeader = await post(rpc(7, "tools/list"));
  check("no version header, no initialize -> treated as 2025-03-26", noHeader.status === 200 && JSON.stringify(noHeader.body?.result?.tools?.map((t: any) => t.name)) === JSON.stringify(ALL_TOOL_NAMES), noHeader.body);

  const modernHeaderNoMeta = await post(rpc(8, "tools/list"), { headers: { "MCP-Protocol-Version": MODERN } });
  check("header 2026-07-28 without _meta -> 400 -32020", modernHeaderNoMeta.status === 400 && modernHeaderNoMeta.body?.error?.code === ERR.headerMismatch, modernHeaderNoMeta.body);

  const bogus = await post(rpc(9, "tools/list"), { headers: { "MCP-Protocol-Version": "1999-01-01" } });
  check("header 1999-01-01 -> 400", bogus.status === 400 && bogus.body?.error?.code === ERR.invalidRequest, bogus.body);

  const future = await post(rpc(10, "initialize", { protocolVersion: "2099-01-01", capabilities: {}, clientInfo: { name: "x", version: "1" } }));
  check("initialize 2099-01-01 -> 2025-11-25", future.body?.result?.protocolVersion === "2025-11-25", future.body);
}

async function transportCases() {
  console.log("transport checks:");
  const lookupsBefore = lookups;
  const evil = await modern("o1", "tools/list", {}, { headers: { Origin: "https://evil.example" } });
  check("foreign Origin -> 403", evil.status === 403 && evil.body?.error?.code === ERR.invalidRequest, evil.body);
  check("foreign Origin rejected before any token lookup", lookups === lookupsBefore, lookups - lookupsBefore);
  const nullOrigin = await modern("o2", "tools/list", {}, { headers: { Origin: "null" } });
  check("Origin null -> 403", nullOrigin.status === 403);
  const allowed = await modern("o3", "tools/list", {}, { headers: { Origin: "https://allowed.example" } });
  check("allowed Origin -> 200", allowed.status === 200, allowed.status);
  const absent = await modern("o4", "tools/list");
  check("absent Origin -> 200", absent.status === 200, absent.status);

  httpsRequired = true;
  const plain = await modern("s1", "tools/list", {}, { headers: { "X-Forwarded-Proto": "http" } });
  check("HTTPS required + X-Forwarded-Proto http -> 403 -32003", plain.status === 403 && plain.body?.error?.code === ERR.forbidden, plain.body);
  const secure = await modern("s2", "tools/list", {}, { headers: { "X-Forwarded-Proto": "https" } });
  check("HTTPS required + X-Forwarded-Proto https -> 200", secure.status === 200, secure.status);
  httpsRequired = false;

  const big = await callDiagram({ title: "big", html: "x".repeat(70 * 1024) });
  check("body over the limit -> 413", big.status === 413, big.status);
  const textPlain = await modern("ct", "tools/list", {}, { headers: { "Content-Type": "text/plain" } });
  check("Content-Type text/plain -> 415", textPlain.status === 415, textPlain.status);
  const badAccept = await modern("ac", "tools/list", {}, { headers: { Accept: "text/html" } });
  check("Accept text/html -> 406", badAccept.status === 406, badAccept.status);
  const batch = await post([rpc(1, "tools/list"), rpc(2, "tools/list")]);
  check("batch -> 400", batch.status === 400 && batch.body?.error?.code === ERR.invalidRequest, batch.body);
  const invalid = await post(null, { raw: "{not json" });
  check("invalid JSON -> 400 -32700", invalid.status === 400 && invalid.body?.error?.code === ERR.parse, invalid.body);
  const responseObj = await post({ jsonrpc: "2.0", id: 1, result: {} });
  check("JSON-RPC response object -> 400", responseObj.status === 400, responseObj.status);

  for (const verb of ["GET", "DELETE"] as const) {
    const res = await finish(await handler[verb](new Request(URL_, { method: verb, headers: { Authorization: `Bearer ${activeToken}` } })));
    check(`${verb} -> 405 Allow: POST`, res.status === 405 && res.headers.get("allow") === "POST", { status: res.status, allow: res.headers.get("allow") });
  }
}

async function toolErrorCases() {
  console.log("tool errors:");
  const before = backendCalls.length;
  const fp = await callDiagram({ title: "t", filePath: "C:/secret/page.html" });
  check("remote filePath -> isError", fp.body?.result?.isError === true && firstText(fp) === "filePath is not supported by the remote server; pass the page in html", fp.body);
  check("remote filePath never reaches the backend", backendCalls.length === before, backendCalls.length - before);
  const empty = await callDiagram({ title: "t", html: "" });
  check("empty html -> isError 'The HTML is empty.'", firstText(empty) === "The HTML is empty.", empty.body);
  const long = await callDiagram({ title: "x".repeat(201), html: "<p>x</p>" });
  check("title over 200 chars -> isError", firstText(long) === "title is too long (max 200)", long.body);
  const nonString = await callDiagram({ title: 42, html: "<p>x</p>" });
  check("non-string title treated as absent", firstText(nonString) === "A title is required.", nonString.body);

  backendMode = "toolError";
  const te = await callDiagram({ title: "t", html: "<p>x</p>" });
  check("ToolError('x', 403) -> isError 'x (HTTP 403)'", te.body?.result?.isError === true && firstText(te) === "x (HTTP 403)", te.body);
  check("isError result has no structuredContent", te.body?.result && !("structuredContent" in te.body.result));

  backendMode = "error";
  const ie = await callDiagram({ title: "t", html: "<p>x</p>" });
  check("unexpected error -> isError 'Internal error'", ie.status === 200 && ie.body?.result?.isError === true && firstText(ie) === "Internal error", ie.body);
  check("internal error detail not leaked", !ie.text.includes("db secret detail"));
  check("unexpected error reported to onUnexpectedError", unexpected.some((e) => e instanceof Error && e.message === "db secret detail"));
  backendMode = "ok";
}

async function tokenCases() {
  console.log("tokens:");
  const g = generateToken();
  check("generateToken matches TOKEN_PATTERN", TOKEN_PATTERN.test(g.token), g.token.length);
  check("tokenHash === hashToken(token), 64 hex, differs from token", g.tokenHash === hashToken(g.token) && /^[0-9a-f]{64}$/.test(g.tokenHash) && g.tokenHash !== g.token);
  check("displayPrefix is the first 12 chars", g.displayPrefix === g.token.slice(0, 12));
  check("two tokens differ", generateToken().token !== generateToken().token);
  check("parseBearer accepts case-insensitive scheme", parseBearer(`bearer ${g.token}`) === g.token);
  check("parseBearer rejects double space, empty token, other scheme, null", parseBearer(`Bearer  ${g.token}`) === null && parseBearer("Bearer ") === null && parseBearer(`Basic ${g.token}`) === null && parseBearer(null) === null);

  const storeDump = JSON.stringify([...records.entries()]);
  check("store never holds a plaintext token", allTokens.every((t) => !storeDump.includes(t)));

  const scopeless = seed("tok-noscope", { scopes: ["other"] });
  check("token without mcp scope -> rejected", (await verifyToken(store, scopeless, new Date())).ok === false);

  const touchesBefore = touches;
  await modern("t1", "tools/list");
  await modern("t2", "tools/list");
  check("lastUsedAt touched at most once within 5 minutes", touches === touchesBefore, touches - touchesBefore);
  const failing: TokenStore = { findByHash: store.findByHash, touch: async () => { throw new Error("touch failed"); } };
  const stale = seed("tok-stale");
  const vr = await verifyToken(failing, stale, new Date());
  check("touch failure does not fail verification", vr.ok === true);

  check("info log line per dispatched request", logs.some((l) => /^\[mcp\] tools\/call upload_html_diagram user=teacher-1 token=tok-active role=teacher era=modern status=200 \d+ms$/.test(l)), logs.slice(-5));
  check("no token string in any log line", logs.every((l) => [...allTokens, scopeless, stale].every((t) => !l.includes(t))));
  check("no Authorization header or html in any log line", logs.every((l) => !/Bearer|<p>/.test(l)));
}

function headerInvariants() {
  console.log("response headers:");
  check("every response has Cache-Control: no-store", allResponses.every((r) => r.headers.get("cache-control") === "no-store"));
  check("no response carries Mcp-Session-Id", allResponses.every((r) => r.headers.get("mcp-session-id") === null));
  check("no response carries CORS headers", allResponses.every((r) => r.headers.get("access-control-allow-origin") === null));
}

async function main() {
  await authCases();
  await modernCases();
  await legacyCases();
  await transportCases();
  await toolErrorCases();
  await tokenCases();
  headerInvariants();
  console.log(failures === 0 ? "\nPASS" : `\nFAIL: ${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
