/**
 * Generation check for 老師自訂工具 apps (lib/html-app-generation.ts). No test
 * framework, no database and no Azure: the handler runs with fake deps and a
 * MockLanguageModelV3 from ai/test.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/checks/html-app-generation.ts
 *
 * Exits 1 on the first failed case, naming it; otherwise prints a pass count.
 */
import assert from "node:assert/strict";
import { simulateReadableStream, type LanguageModelUsage } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { handleGenerateApp, type GenerateAppDeps } from "@/lib/html-app-generation";
import type { AppViewer } from "@/lib/custom-tools-policy";
import type { CustomToolItem } from "@/lib/custom-tools";
import type { SubjectValue } from "@/lib/subjects";
import { TOPIC_SUBJECTS, topicFromEndpoint } from "@/lib/usage-topics";

let passes = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passes++;
  } catch (error) {
    console.error(`FAIL  ${name}`);
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

// ---------------------------------------------------------------- fixtures
const EVIL = '<script src="https://evil.example/x.js"></script>';
const JSDELIVR = '<script src="https://cdn.jsdelivr.net/npm/a@1/a.js"></script>';
const MODEL_JSON = JSON.stringify({
  title: "電路探索",
  html: `<!doctype html><html lang="zh-Hant"><head><meta charset="UTF-8" />${EVIL}${JSDELIVR}</head><body><main>電路</main></body></html>`,
});

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 20, text: 20, reasoning: undefined },
};

function mockModel() {
  return new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: "text", text: MODEL_JSON }],
      finishReason: { unified: "stop", raw: undefined },
      usage: USAGE,
      warnings: [],
    }),
    doStream: async () => {
      const pieces = MODEL_JSON.match(/[\s\S]{1,40}/g) ?? [];
      const chunks: LanguageModelV3StreamPart[] = [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        ...pieces.map((delta): LanguageModelV3StreamPart => ({ type: "text-delta", id: "t1", delta })),
        { type: "text-end", id: "t1" },
        { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage: USAGE },
      ];
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
}

const viewer = (over: Partial<AppViewer>): AppViewer => ({
  userId: "5e0000000000000000000001",
  role: "teacher",
  schoolId: "5c0000000000000000000001",
  classIds: [],
  subjects: ["math", "science"],
  disabledTopics: [],
  ...over,
});

const SCIENCE_TEACHER = viewer({});
const SCIENCE_CLOSED = viewer({ disabledTopics: ["science:custom-tools"] });
const STUDENT = viewer({ userId: "5e0000000000000000000002", role: "student" });

function harness(who: AppViewer) {
  const model = mockModel();
  const usage: SubjectValue[] = [];
  const created: { subject: SubjectValue; title: string; html: string }[] = [];
  const deps: GenerateAppDeps = {
    resolveViewer: async () => ({ ok: true, viewer: who }),
    model: () => model,
    getLocale: async () => "zh-Hant",
    loadEditableApp: async () => ({ ok: false, response: Response.json({ code: "not_found" }, { status: 404 }) }),
    createApp: async (_viewer, fields) => {
      created.push(fields);
      return {
        id: "a00000000000000000000001",
        subject: fields.subject,
        title: fields.title,
        html: fields.html,
      } as CustomToolItem;
    },
    updateAppHtml: async () => {
      throw new Error("not used");
    },
    recordUsage: (subject, pending: PromiseLike<LanguageModelUsage> | LanguageModelUsage) => {
      usage.push(subject);
      Promise.resolve(pending).then(undefined, () => {});
    },
  };
  return { model, usage, created, deps };
}

const post = (body: unknown) =>
  new Request("http://localhost/api/custom-tools/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// ---------------------------------------------------------------- cases
async function main() {
  await check("science teacher JSON: 200, evil script removed, jsdelivr kept, usage recorded", async () => {
    const h = harness(SCIENCE_TEACHER);
    const res = await handleGenerateApp(post({ subject: "science", prompt: "簡單電路" }), h.deps);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { title: string; html: string; item?: unknown };
    assert.equal(body.title, "電路探索");
    assert.ok(!body.html.includes("evil.example"), "evil script removed");
    assert.ok(body.html.includes("cdn.jsdelivr.net/npm/a@1/a.js"), "jsdelivr kept");
    assert.equal(body.item, undefined);
    assert.equal(h.model.doGenerateCalls.length, 1);
    assert.deepEqual(h.usage, ["science"]);
    assert.equal(h.created.length, 0, "nothing saved without save:true");
    const system = h.model.doGenerateCalls[0].prompt.find((m) => m.role === "system");
    assert.ok(system && typeof system.content === "string" && system.content.includes("科目：科學"));
  });

  await check("stream:true returns NDJSON ending with done", async () => {
    const h = harness(SCIENCE_TEACHER);
    const res = await handleGenerateApp(post({ subject: "science", prompt: "簡單電路", stream: true }), h.deps);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "application/x-ndjson; charset=utf-8");
    assert.equal(res.headers.get("Cache-Control"), "no-cache, no-transform");
    assert.equal(res.headers.get("X-Accel-Buffering"), "no");
    const lines = (await res.text())
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { type: string; title?: string; html?: string });
    assert.ok(lines.some((l) => l.type === "delta"), "has delta lines");
    const last = lines[lines.length - 1];
    assert.equal(last.type, "done");
    assert.equal(last.title, "電路探索");
    assert.ok(last.html && !last.html.includes("evil.example") && last.html.includes("cdn.jsdelivr.net"));
    assert.equal(h.model.doStreamCalls.length, 1);
    assert.deepEqual(h.usage, ["science"]);
  });

  await check("closed science:custom-tools: 403 topic_closed, model not called", async () => {
    const h = harness(SCIENCE_CLOSED);
    const res = await handleGenerateApp(post({ subject: "science", prompt: "簡單電路" }), h.deps);
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code: string }).code, "topic_closed");
    assert.equal(h.model.doGenerateCalls.length, 0);
    assert.equal(h.model.doStreamCalls.length, 0);
    assert.deepEqual(h.usage, []);
  });

  await check("student: 403 forbidden, model not called", async () => {
    const h = harness(STUDENT);
    const res = await handleGenerateApp(post({ subject: "science", prompt: "簡單電路", stream: true }), h.deps);
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code: string }).code, "forbidden");
    assert.equal(h.model.doGenerateCalls.length + h.model.doStreamCalls.length, 0);
  });

  await check("save:true creates a science app and returns item", async () => {
    const h = harness(SCIENCE_TEACHER);
    const res = await handleGenerateApp(post({ subject: "science", prompt: "簡單電路", save: true }), h.deps);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { item?: CustomToolItem; html: string };
    assert.equal(h.created.length, 1);
    assert.equal(h.created[0].subject, "science");
    assert.equal(h.created[0].title, "電路探索");
    assert.equal(h.created[0].html, body.html);
    assert.ok(body.item, "response has item");
    assert.equal(body.item.subject, "science");
  });

  await check("math request (no subject) works", async () => {
    const h = harness(SCIENCE_TEACHER);
    const res = await handleGenerateApp(post({ prompt: "分數比較" }), h.deps);
    assert.equal(res.status, 200);
    assert.deepEqual(h.usage, ["math"]);
    const explicit = harness(SCIENCE_TEACHER);
    const res2 = await handleGenerateApp(post({ subject: "math", prompt: "分數比較" }), explicit.deps);
    assert.equal(res2.status, 200);
    assert.deepEqual(explicit.usage, ["math"]);
  });

  await check("invalid subject: 400 invalid_subject", async () => {
    const h = harness(SCIENCE_TEACHER);
    const res = await handleGenerateApp(post({ subject: "physics", prompt: "x" }), h.deps);
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { code: string }).code, "invalid_subject");
    assert.equal(h.model.doGenerateCalls.length, 0);
  });

  await check("body validation", async () => {
    const h = harness(SCIENCE_TEACHER);
    const code = async (body: unknown) => {
      const res = await handleGenerateApp(post(body), h.deps);
      return [res.status, ((await res.json()) as { code: string }).code];
    };
    assert.deepEqual(await code({ subject: "science" }), [400, "validation"]);
    assert.deepEqual(await code({ prompt: "x".repeat(4001) }), [400, "validation"]);
    assert.deepEqual(await code({ prompt: "x", stream: "yes" }), [400, "validation"]);
    assert.deepEqual(await code({ prompt: "x", imageData: "data:text/plain;base64,AAAA" }), [400, "validation"]);
    assert.deepEqual(await code({ prompt: "x", locale: "fr" }), [400, "validation"]);
    assert.deepEqual(await code({ prompt: "x", title: "t".repeat(81) }), [400, "validation"]);
    assert.deepEqual(await code([1]), [400, "validation"]);
    assert.equal(h.model.doGenerateCalls.length, 0);
  });

  await check("usage topics for /api/custom-tools/generate", () => {
    assert.equal(topicFromEndpoint("/api/custom-tools/generate", "science"), "html-app-science");
    assert.equal(topicFromEndpoint("/api/custom-tools/generate"), "html-app-math");
    assert.equal(TOPIC_SUBJECTS["html-app-science"], "science");
    for (const s of ["math", "chinese", "english", "science", "humanities"]) {
      assert.equal(TOPIC_SUBJECTS[`html-app-${s}`], s);
    }
  });

  console.log(`html-app-generation: ${passes} checks passed`);
}

void main();
