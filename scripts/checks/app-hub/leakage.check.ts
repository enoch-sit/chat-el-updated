// Feature: teacher-app-hub-logs-share, Property 14: Logs and responses never contain secrets or speech content
import assert from "node:assert/strict";
import fc from "fast-check";
import { buildSpeechApiLog } from "@/lib/app-logs/api-log-record";
import { handleLogIngest } from "@/lib/app-logs/ingest-handler";
import { handleLogRead } from "@/lib/app-logs/read-handler";
import { handleSpeechPronunciation, handleSpeechRecognize, handleSpeechTts } from "@/lib/speech/handlers";
import { propAsync } from "../speech/harness";
import { audioRequest, makeFakeDeps, VIEWERS, ttsRequest, type FakeApp } from "../speech/fakes";
import { USERS, viewerOf, type AppDoc } from "./fakes";
import { ingestRequest, LOG_APP_ID, makeIngestDeps } from "./log-fakes";
import { arbApiRow, makeReadDeps, makeStore, READ_APP } from "./read-fakes";

const APP = "e00000000000000000000099";
const STORE: Record<string, FakeApp> = {
  [APP]: { subject: "english", userId: VIEWERS.teacher!.userId, authorSchoolId: VIEWERS.teacher!.schoolId },
};
const arbSentinel = fc.string({ minLength: 10, maxLength: 16, unit: fc.constantFrom(..."QZXJKVW".split("")) });

async function capture<T>(fn: () => Promise<T>): Promise<{ value: T; lines: string }> {
  const lines: string[] = [];
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const spy = (...a: unknown[]) => lines.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  console.log = console.info = console.warn = console.error = spy;
  try {
    return { value: await fn(), lines: lines.join("\n") };
  } finally {
    Object.assign(console, saved);
  }
}

async function dump(res: Response): Promise<string> {
  const headers = JSON.stringify([...res.headers.entries()]);
  const body = res.headers.get("content-type")?.includes("json") ? await res.clone().text() : "";
  return headers + body;
}

propAsync(
  "no record, response or console line carries the key, cookie, token, TTS text, reference text or transcript",
  fc.record({ text: arbSentinel, reference: arbSentinel, recognized: arbSentinel, cookie: arbSentinel, token: arbSentinel, fail: fc.boolean() }),
  async (s) => {
    const secrets = [s.cookie, s.token];
    const cookieHeader = { Cookie: `session=${s.cookie}; mcp=${s.token}` };
    // Speech, with a sentinel transcript from the fake Azure client.
    const { deps, spies } = makeFakeDeps({
      store: STORE,
      client: s.fail
        ? { synthesize: async () => Promise.reject(new Error(s.text)), recognize: async () => Promise.reject(new Error(s.recognized)) }
        : { recognize: async () => ({ RecognitionStatus: "Success", DisplayText: s.recognized, NBest: [{ Display: s.recognized }] }) },
    });
    const speechOut = await capture(async () => {
      const a = await handleSpeechTts(ttsRequest({ text: s.text, locale: "en-US", appId: APP }, cookieHeader), deps);
      const b = await handleSpeechRecognize(audioRequest("recognize", { locale: "en-US", appId: APP }, undefined, cookieHeader), deps);
      const c = await handleSpeechPronunciation(
        audioRequest("pronunciation", { locale: "en-US", referenceText: s.reference, appId: APP }, undefined, cookieHeader),
        deps,
      );
      return [await dump(a), await dump(b), await dump(c)].join("\n");
    });
    const records = JSON.stringify(spies.apiLogs.map(buildSpeechApiLog));
    for (const x of [s.text, s.reference, s.recognized, spies.key, ...secrets]) {
      assert.ok(!records.includes(x), "API log record leaked");
      assert.ok(!speechOut.lines.includes(x), "console leaked");
    }
    for (const x of [spies.key, ...secrets, s.text, s.reference]) assert.ok(!speechOut.value.includes(x), "speech response leaked");
    // Log ingest: the record holds exactly the sent data and nothing secret.
    const ingest = makeIngestDeps();
    const ingestOut = await capture(async () =>
      dump(
        await handleLogIngest(
          (() => {
            const r = ingestRequest(JSON.stringify({ level: "info", event: "quiz.done", data: { note: "ok" } }));
            return new Request(r, { headers: { ...Object.fromEntries(r.headers), ...cookieHeader } });
          })(),
          LOG_APP_ID,
          ingest.deps,
        ),
      ),
    );
    const written = JSON.stringify(ingest.written);
    for (const x of [...secrets, spies.key]) {
      assert.ok(!written.includes(x) && !ingestOut.value.includes(x) && !ingestOut.lines.includes(x), "ingest leaked");
    }
    assert.deepEqual(ingest.written[0]?.data, { note: "ok" });
    // Log read.
    const doc: AppDoc = { _id: READ_APP, userId: USERS.T1!.id, title: "App" };
    const store = makeStore(fc.sample(arbApiRow, 3), []);
    const readOut = await capture(async () =>
      dump(
        await handleLogRead(
          new Request(`http://localhost/api/custom-tools/${READ_APP}/logs`, { headers: cookieHeader }),
          READ_APP,
          makeReadDeps({ viewer: viewerOf(USERS.T1!), doc, store }),
        ),
      ),
    );
    for (const x of secrets) assert.ok(!readOut.value.includes(x) && !readOut.lines.includes(x), "read leaked");
  },
  { numRuns: 100 },
);
