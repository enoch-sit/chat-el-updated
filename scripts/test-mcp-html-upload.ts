/**
 * Protocol smoke test for scripts/mcp-html-upload.ts. No test framework: it
 * spawns the server over stdio, writes every request at once, closes stdin
 * (so it also checks that in-flight replies survive EOF), and asserts on the
 * replies by id.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/test-mcp-html-upload.ts
 *
 * Nothing leaves this machine. CHAT_EL_BASE_URL points at a stub HTTP server
 * on 127.0.0.1 that this script starts; it answers every request with 403
 * after a short delay, so the one tool call that gets as far as the network
 * fails as a tool error while still being in flight at stdin EOF.
 */

import { spawn } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

const MODERN = "2026-07-28";
const META = {
  "io.modelcontextprotocol/protocolVersion": MODERN,
  "io.modelcontextprotocol/clientInfo": { name: "smoke-test", version: "1.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

type Reply = { id?: string | number | null; result?: any; error?: { code: number; message: string; data?: any } };

let failures = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  if (ok) {
    console.log(`  ok    ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail === undefined ? "" : `\n        ${JSON.stringify(detail)}`}`);
  }
}

async function startStub(): Promise<{ url: string; hits: () => number; close: () => void }> {
  let count = 0;
  const server = http.createServer((req, res) => {
    // The stdio server's role lookup (GET /api/auth/me) is not an upload call.
    if (!req.url?.startsWith("/api/auth/me")) count++;
    req.resume();
    setTimeout(() => {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "stub refuses" }));
    }, 300);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, hits: () => count, close: () => server.close() };
}

/** Run one server process with these stdin lines; resolve with replies keyed by id and the exit code. */
function runSession(baseUrl: string, lines: string[]): Promise<{ byId: Map<unknown, Reply>; all: Reply[]; code: number | null }> {
  const tsx = path.resolve("node_modules/tsx/dist/cli.mjs");
  const child = spawn(process.execPath, [tsx, "scripts/mcp-html-upload.ts"], {
    env: {
      ...process.env,
      CHAT_EL_BASE_URL: baseUrl,
      CHAT_EL_SESSION: "smoke-test-cookie",
      CHAT_EL_ALLOW_REMOTE: "",
      NEXT_PUBLIC_BASE_PATH: "",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => child.kill(), 30_000);

  child.stdin.end(lines.map((l) => l + "\n").join(""));

  return new Promise((resolve) => {
    child.on("close", (code) => {
      clearTimeout(timer);
      const all: Reply[] = [];
      for (const line of out.split("\n")) {
        if (!line.trim()) continue;
        try {
          all.push(JSON.parse(line) as Reply);
        } catch {
          check("stdout carries only JSON-RPC lines", false, line);
        }
      }
      if (code !== 0) console.log(err);
      resolve({ byId: new Map(all.map((r) => [r.id, r])), all, code });
    });
  });
}

const req = (id: string | number, method: string, params?: unknown) =>
  JSON.stringify(params === undefined ? { jsonrpc: "2.0", id, method } : { jsonrpc: "2.0", id, method, params });

async function modernFlow(baseUrl: string, stubHits: () => number) {
  console.log(`modern client (${MODERN}):`);
  const { byId, code } = await runSession(baseUrl, [
    req("discover", "server/discover", { _meta: META }),
    req("discover-old", "server/discover", { _meta: { ...META, "io.modelcontextprotocol/protocolVersion": "2099-01-01" } }),
    req("list-1", "tools/list", { _meta: META }),
    req("list-2", "tools/list", { _meta: META }),
    req("no-meta", "tools/list"),
    req("no-caps", "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": MODERN } }),
    req("ping", "ping", { _meta: META }),
    req("unknown-tool", "tools/call", { name: "nope", arguments: {}, _meta: META }),
    req("bad-file", "tools/call", {
      name: "upload_html_material",
      arguments: { title: "t", subject: "math", filePath: "not-html.txt" },
      _meta: META,
    }),
    req("in-flight", "tools/call", {
      name: "upload_html_diagram",
      arguments: { title: "smoke", html: "<p>smoke</p>" },
      _meta: META,
    }),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    "this is not json",
  ]);

  check("exits 0 after stdin EOF", code === 0, code);

  const d = byId.get("discover")?.result;
  check("server/discover resultType complete", d?.resultType === "complete", d);
  check("server/discover supportedVersions includes 2026-07-28", Array.isArray(d?.supportedVersions) && d.supportedVersions.includes(MODERN), d);
  check("server/discover advertises tools capability", typeof d?.capabilities?.tools === "object");
  check("server/discover has ttlMs >= 0 and cacheScope", Number.isInteger(d?.ttlMs) && d.ttlMs >= 0 && ["public", "private"].includes(d?.cacheScope), d);
  check("server/discover _meta serverInfo", typeof d?._meta?.["io.modelcontextprotocol/serverInfo"]?.name === "string", d?._meta);

  const old = byId.get("discover-old")?.error;
  check("unsupported version -> -32022", old?.code === -32022, byId.get("discover-old"));
  check("-32022 data lists supported, echoes requested", Array.isArray(old?.data?.supported) && old.data.supported.includes(MODERN) && !old.data.supported.includes("2099-01-01") && old?.data?.requested === "2099-01-01", old);

  const l1 = byId.get("list-1")?.result;
  const l2 = byId.get("list-2")?.result;
  const names: string[] = (l1?.tools ?? []).map((t: { name: string }) => t.name);
  check("tools/list resultType complete", l1?.resultType === "complete", l1);
  check("tools/list has ttlMs and cacheScope", Number.isInteger(l1?.ttlMs) && l1.ttlMs >= 0 && ["public", "private"].includes(l1?.cacheScope));
  check("tools/list returns both tools", names.includes("upload_html_diagram") && names.includes("upload_html_material"), names);
  check("tools/list sorted by name", JSON.stringify(names) === JSON.stringify([...names].sort()), names);
  check("tools/list deterministic across calls", JSON.stringify(l1?.tools) === JSON.stringify(l2?.tools));
  for (const t of l1?.tools ?? []) {
    check(`${t.name}: title, annotations, inputSchema, outputSchema`, typeof t.title === "string" && typeof t.annotations === "object" && t.inputSchema?.type === "object" && t.outputSchema?.type === "object", t);
  }

  check("request without _meta protocolVersion (no initialize) -> -32602", byId.get("no-meta")?.error?.code === -32602, byId.get("no-meta"));
  check("request without clientCapabilities -> -32602", byId.get("no-caps")?.error?.code === -32602, byId.get("no-caps"));
  check("ping removed in 2026-07-28 -> -32601", byId.get("ping")?.error?.code === -32601, byId.get("ping"));
  check("unknown tool -> -32602 protocol error", byId.get("unknown-tool")?.error?.code === -32602, byId.get("unknown-tool"));

  const bad = byId.get("bad-file")?.result;
  check("tools/call validation failure -> isError result, resultType complete", bad?.isError === true && bad?.resultType === "complete" && /\.html or \.htm/.test(bad?.content?.[0]?.text ?? ""), bad);
  check("error result has no structuredContent", bad && !("structuredContent" in bad));

  const fly = byId.get("in-flight")?.result;
  check("in-flight tools/call answered after stdin EOF", fly !== undefined, byId.get("in-flight"));
  check("upstream 403 -> isError with HTTP status", fly?.isError === true && /HTTP 403/.test(fly?.content?.[0]?.text ?? ""), fly);
  check("only the in-flight call reached the stub", stubHits() === 1, stubHits());

  check("parse error -> -32700 with id null", byId.get(null)?.error?.code === -32700, byId.get(null));
  check("no reply to notifications", byId.size === 11, [...byId.keys()]);
}

async function legacyFlow(baseUrl: string) {
  console.log("legacy client (initialize):");
  const supported = await runSession(baseUrl, [
    req(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "legacy", version: "1" } }),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    req(2, "ping"),
    req(3, "tools/list"),
    req(4, "tools/call", { name: "upload_html_diagram", arguments: { title: "" , html: "<p>x</p>" } }),
  ]);
  const init = supported.byId.get(1)?.result;
  check("initialize 2025-06-18 -> 2025-06-18", init?.protocolVersion === "2025-06-18", init);
  check("initialize returns serverInfo and tools capability", typeof init?.serverInfo?.name === "string" && typeof init?.capabilities?.tools === "object", init);
  check("legacy ping -> {}", JSON.stringify(supported.byId.get(2)?.result) === "{}", supported.byId.get(2));
  check("legacy tools/list without _meta", supported.byId.get(3)?.result?.tools?.length === 13, supported.byId.get(3));
  check("legacy tools/call error path -> isError", supported.byId.get(4)?.result?.isError === true, supported.byId.get(4));
  check("legacy session exits 0", supported.code === 0, supported.code);

  const future = await runSession(baseUrl, [req(1, "initialize", { protocolVersion: "2099-01-01", capabilities: {}, clientInfo: { name: "legacy", version: "1" } })]);
  const v = future.byId.get(1)?.result?.protocolVersion;
  check("initialize 2099-01-01 is not echoed; server offers 2025-11-25", v === "2025-11-25", future.byId.get(1));
}

async function main() {
  const stub = await startStub();
  try {
    await modernFlow(stub.url, stub.hits);
    await legacyFlow(stub.url);
  } finally {
    stub.close();
  }
  console.log(failures === 0 ? "\nPASS" : `\nFAIL: ${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
