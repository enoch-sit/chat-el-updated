// Bridge copy, the Workspace iframe, and the admin report pure paths.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SPEECH_ERROR_COPY } from "@/components/custom-tools/speech/speech-copy";
import { LOCALES } from "@/lib/i18n/config";
import { SPEECH_ERROR_CODES } from "@/lib/speech/protocol";
import { check } from "./harness";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

check("every Speech_Error_Code has a message in zh-Hant and en", () => {
  assert.equal(SPEECH_ERROR_CODES.length, 11);
  for (const locale of LOCALES) {
    for (const code of SPEECH_ERROR_CODES) {
      const text = SPEECH_ERROR_COPY[locale][code];
      assert.ok(typeof text === "string" && text.trim().length > 0, `${locale} ${code}`);
    }
  }
});

check("Workspace iframe keeps its sandbox; shim goes in after sanitizing", () => {
  const src = read("components/custom-tools/CustomToolsWorkspace.tsx");
  assert.ok(src.includes('sandbox="allow-scripts"'));
  assert.ok(src.includes('allow="fullscreen"'));
  // Code only: the existing doc comment names allow-same-origin to explain why it is absent.
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.ok(!code.includes("allow-same-origin"));
  assert.ok(!/microphone/i.test(code), "microphone permission on the iframe");
  assert.match(src, /injectFullscreenShim\(injectSpeechShim\(sanitizeAiToolHtml\(/);
  assert.match(src, /useSpeechBridge\(/);
  assert.match(src, /<RecordingPanel/);
  assert.match(src, /SPEECH_STARTER_PROMPT_EN/);
});

check("admin speech report: topic filter short-circuits, route adds speech, page shows the card", () => {
  const q = read("lib/speech/usage-query.ts");
  assert.match(q, /if \(filters\.topic && filters\.topic !== CUSTOM_TOOLS_TOPIC\) return emptySpeechReport\(\);/);
  assert.ok(q.indexOf("emptySpeechReport();") < q.indexOf("buildUsageMatch({"));
  assert.match(read("app/api/admin/token-usage/route.ts"), /buildSpeechReport\(filters, directory/);
  assert.match(read("app/api/admin/token-usage/route.ts"), /requireAdmin\(\)/);
  const page = read("app/admin/token-usage/page.tsx");
  assert.ok(page.includes("語音用量（Azure Speech，估算）"));
  assert.ok(page.includes("未設定單價"));
  assert.ok(page.includes("估算 / estimate"));
});
