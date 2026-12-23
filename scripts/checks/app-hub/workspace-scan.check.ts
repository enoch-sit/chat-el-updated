// Source scans of the Workspace iframe, the shim pipeline and the log shim.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { LOG_SHIM_JS } from "@/components/custom-tools/log/log-shim";
import { check } from "../speech/harness";

const root = path.join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

check("Workspace iframe keeps sandbox=allow-scripts and allow=fullscreen", () => {
  const src = read("components/custom-tools/CustomToolsWorkspace.tsx");
  assert.ok(src.includes('sandbox="allow-scripts"'));
  assert.ok(src.includes('allow="fullscreen"'));
  // Code only: a doc comment names allow-same-origin to explain why it is absent.
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.ok(!code.includes("allow-same-origin"));
  assert.ok(!/microphone/i.test(code));
});

check("Workspace renders through the log, fullscreen and speech shims", () => {
  const src = read("components/custom-tools/CustomToolsWorkspace.tsx");
  assert.ok(src.includes("injectLogShim(injectFullscreenShim(injectSpeechShim(sanitizeAiToolHtml("));
  assert.ok(src.includes("useLogBridge("));
});

check("log shim and bridge use no other network path", () => {
  for (const banned of ["fetch(", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon", "import("]) {
    assert.ok(!LOG_SHIM_JS.includes(banned), banned);
  }
  const bridge = read("components/custom-tools/log/useLogBridge.ts");
  assert.ok(bridge.includes("e.source !== frame"), "source-window check");
  assert.equal((bridge.match(/fetch\(/g) ?? []).length, 1, "one fetch, to the log route");
});
