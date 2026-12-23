// Repository-wide source scans for the Teacher App Hub, app logs and share controls.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { API_ERROR_CODES, API_ERROR_COPY } from "@/components/app-hub/api-error-copy";
import { HUB_COPY } from "@/components/app-hub/hub-copy";
import { SHARE_STATE_COPY } from "@/components/app-hub/ShareStateBadge";
import { SCHOOL_POLICY_COPY } from "@/components/admin/school-policy-copy";
import { LOG_COPY } from "@/components/app-logs/log-copy";
import { SHARE_DIALOG_COPY } from "@/components/custom-tools/share/share-copy";
import { buildAppSystemPrompt } from "@/lib/html-app-prompts";
import { htmlAppsTools } from "@/lib/mcp/tools/html-apps";
import { check } from "../speech/harness";

const root = path.join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

function walk(dir: string): string[] {
  const abs = path.join(root, dir);
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [dir];
  return readdirSync(abs).flatMap((f) => walk(`${dir}/${f}`));
}

/** Files this feature added or changed. */
const FEATURE_FILES = [
  "lib/share-control.ts",
  "lib/share-control-server.ts",
  ...walk("lib/app-logs"),
  ...walk("lib/app-hub"),
  "lib/mcp/share-html-app-body.ts",
  "lib/custom-tools-policy.ts",
  "lib/custom-tools-server.ts",
  "lib/custom-tools-service.ts",
  "lib/custom-tools.ts",
  "lib/speech/handlers.ts",
  "lib/speech/service.ts",
  "lib/speech/protocol.ts",
  "lib/html-app-prompts.ts",
  "lib/mcp/tools/html-apps.ts",
  "models/AppApiLog.ts",
  "models/AppCustomLog.ts",
  "models/AppLogRateWindow.ts",
  "models/CustomTool.ts",
  "models/School.ts",
  ...walk("components/app-hub"),
  ...walk("components/app-logs"),
  ...walk("components/custom-tools/log"),
  ...walk("components/custom-tools/share"),
  "components/custom-tools/AppShareControlDialog.tsx",
  "components/custom-tools/CustomToolsWorkspace.tsx",
  "components/custom-tools/speech/useSpeechBridge.ts",
  "components/CustomToolsSidebar.tsx",
  "components/admin/SchoolSharePolicyFields.tsx",
  "components/admin/school-policy-copy.ts",
  "app/api/teacher/apps/route.ts",
  "app/api/custom-tools/[id]/logs/route.ts",
  "app/teacher/apps/page.tsx",
  "app/teacher/apps/[id]/logs/page.tsx",
  "app/admin/custom-tools/[id]/logs/page.tsx",
  "app/admin/custom-tools/page.tsx",
  "app/admin/schools/page.tsx",
  "app/api/admin/schools/route.ts",
  "app/api/admin/schools/[id]/route.ts",
  "app/page.tsx",
  "scripts/upload-html.ts",
  "scripts/lib/share-args.ts",
  "scripts/lib/fake-custom-tools-api.ts",
  ...walk("scripts/checks/app-hub"),
];

const PLUGIN_IMPORT = /from\s+["'][^"']*(\/plugins\/|\/plugins["']|server-plugins|mcp\/tools\/index|mcp\/tools["']|PluginAutomationRun|SubjectPluginState|scripts\/chat-el|test-plugins|test-mcp-http)/;

/** Import lines that are not `import type`. */
const valueImports = (src: string) =>
  src
    .split("\n")
    .filter((l) => /^\s*import\s/.test(l) && !/^\s*import\s+type\s/.test(l))
    .join("\n");

check("policy and share-control stay pure; share-control reads no clock", () => {
  for (const file of ["lib/custom-tools-policy.ts", "lib/share-control.ts"]) {
    const imports = valueImports(read(file));
    assert.ok(!imports.includes("server-only"), file);
    assert.ok(!imports.includes("@/models"), file);
    assert.ok(!imports.includes("@/lib/mongodb"), file);
  }
  const sc = read("lib/share-control.ts");
  assert.ok(!sc.includes("Date.now("));
  const bare = sc.split("\n").filter((l) => l.includes("new Date()") && !/^\s*(\/\/|\*)/.test(l));
  for (const line of bare) assert.match(line, /now: Date = new Date\(\)/, `clock read: ${line.trim()}`);
});

check("no feature file imports plugin code or adds a NEXT_PUBLIC_ name", () => {
  assert.ok(FEATURE_FILES.length > 60, `only ${FEATURE_FILES.length} files`);
  for (const file of FEATURE_FILES) {
    const src = read(file);
    assert.ok(!PLUGIN_IMPORT.test(src), `${file} imports plugin code`);
    if (!file.startsWith("scripts/checks/")) assert.ok(!/NEXT_PUBLIC_/.test(src), `${file} names NEXT_PUBLIC_`);
  }
});

check("ChatElLog is documented in the prompt, MCP descriptions, CLI help and docs", () => {
  for (const s of ["math", "english"] as const) {
    for (const locale of ["zh-Hant", "en"] as const) assert.ok(buildAppSystemPrompt(s, locale).includes("window.ChatElLog"));
  }
  const tools = htmlAppsTools({});
  for (const name of ["create_html_app", "generate_html_app"]) {
    assert.ok(tools.find((t) => t.definition.name === name)!.definition.description!.includes("ChatElLog"), name);
  }
  assert.ok(read("scripts/upload-html.ts").includes("Logging in apps"));
  assert.ok(read("lib/app-logs/prompt.ts").includes("window.ChatElLog"));
  const docs = read("docs/mcp-remote.md");
  assert.ok(docs.includes("window.ChatElLog"));
  assert.ok(docs.includes("Share states"));
});

function sameShape(a: unknown, b: unknown, at: string) {
  if (typeof a === "function") {
    assert.equal(typeof b, "function", at);
    return;
  }
  if (a && typeof a === "object") {
    assert.ok(b && typeof b === "object", at);
    assert.deepEqual(Object.keys(a as object).sort(), Object.keys(b as object).sort(), at);
    for (const k of Object.keys(a as object)) sameShape((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
    return;
  }
  assert.equal(typeof a, typeof b, at);
  if (typeof a === "string") assert.ok((b as string).trim().length > 0 && a.trim().length > 0, `${at} empty`);
}

check("copy tables have the same keys in zh-Hant and en; every API error code has a message", () => {
  const tables = { API_ERROR_COPY, HUB_COPY, SHARE_STATE_COPY, SCHOOL_POLICY_COPY, LOG_COPY, SHARE_DIALOG_COPY };
  for (const [name, t] of Object.entries(tables)) sameShape(t["zh-Hant"], t.en, name);
  for (const code of API_ERROR_CODES) {
    assert.ok(API_ERROR_COPY["zh-Hant"][code] && API_ERROR_COPY.en[code], code);
  }
});
