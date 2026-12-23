// The generation prompt, the starter example, the MCP text and the CLI help.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { buildAppSystemPrompt } from "@/lib/html-app-prompts";
import { LOCALES } from "@/lib/i18n/config";
import { htmlAppsTools } from "@/lib/mcp/tools/html-apps";
import { CURATED_VOICES, SPEECH_LOCALES } from "@/lib/speech/catalog";
import { SPEECH_MCP_CREATE_NOTE, SPEECH_MCP_GENERATE_NOTE, SPEECH_STARTER_PROMPT_EN } from "@/lib/speech/prompt";
import { SPEECH_ERROR_CODES } from "@/lib/speech/protocol";
import { ALL_SUBJECTS } from "./fakes";
import { check } from "./harness";

const ROOT = path.resolve(__dirname, "..", "..", "..");

check("system prompt carries the speech section for every subject and locale", () => {
  for (const subject of ALL_SUBJECTS) {
    for (const locale of LOCALES) {
      const p = buildAppSystemPrompt(subject, locale);
      for (const m of ["isAvailable()", "speak(", "stop()", "recognize(", "assess("]) assert.ok(p.includes(`ChatElSpeech.${m}`), m);
      for (const l of SPEECH_LOCALES) assert.ok(p.includes(`"${l}"`), l);
      for (const l of SPEECH_LOCALES) for (const v of CURATED_VOICES[l]) assert.ok(p.includes(v.name), v.name);
      assert.ok(p.includes('發音評估 assess 目前只支援 "en-US"'));
      assert.ok(p.includes("每次錄音最長 30 秒"));
      for (const f of ["recognizedText", "accuracyScore", "fluencyScore", "completenessScore", "pronunciationScore", "durationSeconds", "noMatch", "errorType"]) {
        assert.ok(p.includes(f), f);
      }
      for (const c of SPEECH_ERROR_CODES) assert.ok(p.includes(c), c);
      assert.ok(p.includes("顯示任何語音按鈕前必須先呼叫"));
      for (const banned of ["getUserMedia", "MediaRecorder", "speechSynthesis", "webkitSpeechRecognition", "<script>", "/api/speech"]) {
        assert.ok(p.includes(banned), banned);
      }
      if (locale === "en" && subject !== "english") assert.ok(p.includes("OVERRIDES every language rule above"));
    }
  }
});

check("starter prompt mentions speak, assess, en-US and the four scores", () => {
  for (const s of ["ChatElSpeech.speak", "ChatElSpeech.assess", "en-US", "accuracy", "fluency", "completeness", "pronunciation scores", "isAvailable"]) {
    assert.ok(SPEECH_STARTER_PROMPT_EN.includes(s), s);
  }
});

check("MCP descriptions mention ChatElSpeech and sharing; no speech tool", () => {
  for (const local of [true, false]) {
    const tools = htmlAppsTools(local ? { readLocalFile: () => ({ bytes: new Uint8Array(), filename: "a.html" }) } as never : ({} as never));
    const byName = new Map(tools.map((t) => [t.definition.name, t.definition.description]));
    assert.ok(byName.get("create_html_app")!.includes(SPEECH_MCP_CREATE_NOTE));
    assert.ok(byName.get("generate_html_app")!.includes(SPEECH_MCP_GENERATE_NOTE));
    assert.ok(byName.get("generate_html_app")!.includes("share_html_app"));
    assert.ok(byName.get("share_html_app")!.includes("deployed to pupils"));
    for (const name of byName.keys()) assert.ok(!/speech/i.test(name), name);
  }
});

check("CLI help explains ChatElSpeech and that share deploys to pupils", () => {
  const upload = readFileSync(path.join(ROOT, "scripts/upload-html.ts"), "utf8");
  assert.ok(upload.includes("window.ChatElSpeech"));
  assert.ok(upload.includes("share is how an app is deployed to pupils"));
  // scripts/chat-el.ts is the unified CLI; checked where it exists.
  const chatElPath = path.join(ROOT, "scripts/chat-el.ts");
  if (existsSync(chatElPath)) {
    const chatEl = readFileSync(chatElPath, "utf8");
    assert.ok(chatEl.includes("window.ChatElSpeech"));
    assert.ok(chatEl.includes("deploys an app to pupils"));
  }
});
