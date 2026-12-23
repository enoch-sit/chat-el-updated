// Example checks for lib/speech/handlers.ts.
import assert from "node:assert/strict";
import {
  handleSpeechPronunciation,
  handleSpeechRecognize,
  handleSpeechStatus,
  handleSpeechTts,
} from "@/lib/speech/handlers";
import { SpeechClientError } from "@/lib/speech/azure-client";
import { parseSpeechEnv } from "@/lib/speech/env";
import {
  audioRequest,
  bodyJson,
  makeFakeDeps,
  MISSING_APP,
  PRIVATE_APP,
  SHARED_APP,
  ttsRequest,
  VIEWERS,
  wavBytes,
} from "./fakes";
import { check } from "./harness";

const status = (headers: Record<string, string> = {}) => new Request("http://localhost/api/speech/status", { headers });
const unavailable = parseSpeechEnv({}, () => {});

check("status: exactly five keys, no-store, available flag", async () => {
  const { deps } = makeFakeDeps();
  const res = await handleSpeechStatus(status(), deps);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await bodyJson(res);
  assert.deepEqual(Object.keys(body).sort(), ["available", "limits", "locales", "pronunciationLocales", "voices"]);
  assert.equal(body.available, true);
  const off = await bodyJson(await handleSpeechStatus(status(), makeFakeDeps({ config: unavailable }).deps));
  assert.equal(off.available, false);
});

check("status and POST routes: Bearer and no session give 401", async () => {
  for (const handler of [handleSpeechStatus, handleSpeechTts, handleSpeechRecognize, handleSpeechPronunciation]) {
    const bearer = new Request("http://localhost/x", { method: "POST", headers: { Authorization: "Bearer abc" } });
    assert.equal((await handler(bearer, makeFakeDeps().deps)).status, 401);
    const anon = new Request("http://localhost/x", { method: "POST" });
    const res = await handler(anon, makeFakeDeps({ viewer: null }).deps);
    assert.equal(res.status, 401);
    assert.equal((await bodyJson(res)).code, "unauthorized");
  }
});

check("unavailable config gives 503 on all three POST routes", async () => {
  const reqs = [
    () => handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", subject: "english" }), makeFakeDeps({ config: unavailable }).deps),
    () => handleSpeechRecognize(audioRequest("recognize", { locale: "en-US", subject: "english" }), makeFakeDeps({ config: unavailable }).deps),
    () =>
      handleSpeechPronunciation(
        audioRequest("pronunciation", { locale: "en-US", referenceText: "hi", subject: "english" }),
        makeFakeDeps({ config: unavailable }).deps,
      ),
  ];
  for (const run of reqs) {
    const res = await run();
    assert.equal(res.status, 503);
    assert.equal((await bodyJson(res)).code, "speech_unavailable");
  }
});

check("tts success: audio/mpeg, no-store, Content-Length, usage recorded once", async () => {
  const { deps, spies } = makeFakeDeps();
  const res = await handleSpeechTts(ttsRequest({ text: "  Good morning.  ", locale: "en-US", appId: SHARED_APP }), deps);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "audio/mpeg");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("content-length"), "4");
  assert.equal(spies.recorded.length, 1);
  assert.equal(spies.recorded[0]!.subject, "english");
  assert.equal(spies.recorded[0]!.text, "Good morning.");
  assert.equal(spies.recorded[0]!.voice, "en-US-JennyNeural");
});

check("client timeout gives 504 speech_failed; other failures 502", async () => {
  const timeout = makeFakeDeps({
    client: { synthesize: async () => Promise.reject(new SpeechClientError("tts", "timeout", "en-US")) },
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const res = await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", subject: "english" }), timeout.deps);
    assert.equal(res.status, 504);
    assert.deepEqual(await bodyJson(res), { error: "Speech service error", code: "speech_failed" });
    assert.equal(timeout.spies.recorded.length, 0);
    const bad = makeFakeDeps({ client: { recognize: async () => Promise.reject(new SpeechClientError("recognize", 500, "en-US")) } });
    const r2 = await handleSpeechRecognize(audioRequest("recognize", { locale: "en-US", subject: "english" }), bad.deps);
    assert.equal(r2.status, 502);
    const err = makeFakeDeps({ client: { recognize: async () => ({ RecognitionStatus: "Error" }) } });
    const r3 = await handleSpeechRecognize(audioRequest("recognize", { locale: "en-US", subject: "english" }), err.deps);
    assert.equal(r3.status, 502);
  } finally {
    console.warn = warn;
  }
});

check("rate limit denial: 429 with Retry-After, quota and client not called", async () => {
  const { deps, spies } = makeFakeDeps({ rateLimit: async () => ({ allowed: false, retryAfterSeconds: 7 }) });
  const res = await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", subject: "english" }), deps);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "7");
  assert.equal((await bodyJson(res)).code, "rate_limited");
  assert.equal(spies.quotaCalls.length, 0);
  assert.equal(spies.clientCalls.length, 0);
});

check("quota is called before the client with the caller's details; a denial is 429 quota_exceeded", async () => {
  const { deps, spies } = makeFakeDeps();
  await handleSpeechRecognize(audioRequest("recognize", { locale: "zh-HK", subject: "english" }, wavBytes(2)), deps);
  assert.deepEqual(spies.order, ["quota", "client"]);
  assert.deepEqual(spies.quotaCalls[0], {
    userId: VIEWERS.teacher!.userId,
    role: "teacher",
    schoolId: VIEWERS.teacher!.schoolId,
    operation: "recognize",
    estimatedUnits: { audioSeconds: 2 },
  });
  const denied = makeFakeDeps({ quota: async () => ({ allowed: false, reason: "monthly_cap" }) });
  const res = await handleSpeechTts(ttsRequest({ text: "hello", locale: "en-US", subject: "english" }), denied.deps);
  assert.equal(res.status, 429);
  assert.equal((await bodyJson(res)).code, "quota_exceeded");
  assert.equal(denied.spies.clientCalls.length, 0);
});

check("recorder: never on 4xx / 5xx; a throwing recorder leaves the 200", async () => {
  const bad = makeFakeDeps();
  await handleSpeechTts(ttsRequest({ text: "", locale: "en-US", subject: "english" }), bad.deps);
  assert.equal(bad.spies.recorded.length, 0);
  const err = console.error;
  console.error = () => {};
  try {
    const throwing = makeFakeDeps({
      recordUsage: () => {
        throw new Error("db down");
      },
    });
    const res = await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", subject: "english" }), throwing.deps);
    assert.equal(res.status, 200);
  } finally {
    console.error = err;
  }
});

check("recognize and pronunciation results, including noMatch", async () => {
  const r = await handleSpeechRecognize(audioRequest("recognize", { locale: "en-US", subject: "english" }, wavBytes(1.84)), makeFakeDeps().deps);
  assert.deepEqual(await bodyJson(r), { text: "Good morning.", durationSeconds: 1.84 });
  const nm = makeFakeDeps({ client: { recognize: async () => ({ RecognitionStatus: "NoMatch" }) } });
  const r2 = await handleSpeechRecognize(audioRequest("recognize", { locale: "en-US", subject: "english" }, wavBytes(2.1)), nm.deps);
  assert.deepEqual(await bodyJson(r2), { text: "", durationSeconds: 2.1, noMatch: true });
  const p = await handleSpeechPronunciation(
    audioRequest("pronunciation", { locale: "en-US", referenceText: "Good morning.", subject: "english" }),
    makeFakeDeps().deps,
  );
  const pb = await bodyJson(p);
  assert.equal(pb.pronunciationScore, 91.4);
  assert.deepEqual(pb.words, [
    { word: "Good", accuracyScore: 95, errorType: "None" },
    { word: "morning", accuracyScore: 89, errorType: "None" },
  ]);
  const zh = await handleSpeechPronunciation(
    audioRequest("pronunciation", { locale: "zh-HK", referenceText: "早晨", subject: "english" }),
    makeFakeDeps().deps,
  );
  assert.equal(zh.status, 400);
});

check("WAV errors map to 400 validation / 413 too_large without calling the client", async () => {
  for (const route of ["recognize", "pronunciation"] as const) {
    const fields: Record<string, string> =
      route === "recognize" ? { locale: "en-US", subject: "english" } : { locale: "en-US", referenceText: "hi", subject: "english" };
    const handler = route === "recognize" ? handleSpeechRecognize : handleSpeechPronunciation;
    for (const [audio, statusCode, code] of [
      [new TextEncoder().encode("not a wav"), 400, "validation"],
      [wavBytes(0.2), 400, "validation"],
      [wavBytes(31), 413, "too_large"],
    ] as const) {
      const { deps, spies } = makeFakeDeps();
      const res = await handler(audioRequest(route, fields, audio as Uint8Array), deps);
      assert.equal(res.status, statusCode, `${route} ${statusCode}`);
      assert.equal((await bodyJson(res)).code, code);
      assert.equal(spies.clientCalls.length, 0);
    }
    const { deps } = makeFakeDeps();
    const huge = await handler(audioRequest(route, fields, null, { "content-length": String(2_000_000) }), deps);
    assert.equal(huge.status, 413);
  }
});

check("authorization matrix", async () => {
  const tts = (viewerKey: keyof typeof VIEWERS, target: Record<string, string>) =>
    handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", ...target }), makeFakeDeps({ viewer: VIEWERS[viewerKey] }).deps);
  const cases: [keyof typeof VIEWERS, Record<string, string>, number, string | null][] = [
    ["admin", { appId: SHARED_APP }, 200, null],
    ["admin", { subject: "english" }, 200, null],
    ["teacher", { appId: SHARED_APP }, 200, null],
    ["teacher", { subject: "english" }, 200, null],
    ["teacherClosed", { appId: SHARED_APP }, 404, "not_found"],
    ["teacherClosed", { subject: "english" }, 403, "forbidden"],
    ["student", { appId: SHARED_APP }, 200, null],
    ["student", { appId: PRIVATE_APP }, 404, "not_found"],
    ["studentOther", { appId: SHARED_APP }, 404, "not_found"],
    ["student", { subject: "english" }, 403, "forbidden"],
    ["teacher", { appId: MISSING_APP }, 404, "not_found"],
    ["teacher", { appId: "not-an-id" }, 404, "not_found"],
    ["teacher", {}, 400, "validation"],
  ];
  for (const [viewer, target, code, errorCode] of cases) {
    const res = await tts(viewer, target);
    assert.equal(res.status, code, `${viewer} ${JSON.stringify(target)}`);
    if (errorCode) assert.equal((await bodyJson(res)).code, errorCode);
  }
  const anon = await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", subject: "english" }), makeFakeDeps({ viewer: null }).deps);
  assert.equal(anon.status, 401);
});

check("the app's stored subject wins over a client subject", async () => {
  const { deps, spies } = makeFakeDeps();
  await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", appId: PRIVATE_APP, subject: "english" }), deps);
  assert.equal(spies.recorded[0]!.subject, "math");
});

// ------------------------------------------------- per-app speech switch

const SWITCHED = "e00000000000000000000003";
const switchedStore = {
  [SWITCHED]: {
    subject: "english" as const,
    userId: VIEWERS.teacher!.userId,
    authorSchoolId: VIEWERS.teacher!.schoolId,
    sharedWithStudents: true,
    sharedClassIds: [...VIEWERS.student!.classIds],
    speechEnabled: false,
  },
};

check("speech switch off: pupil gets 403 speech_unavailable without quota or Azure", async () => {
  const { deps, spies } = makeFakeDeps({ viewer: VIEWERS.student!, store: switchedStore });
  const res = await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", appId: SWITCHED }), deps);
  assert.equal(res.status, 403);
  assert.equal((await bodyJson(res)).code, "speech_unavailable");
  assert.equal(spies.quotaCalls.length, 0);
  assert.equal(spies.clientCalls.length, 0);
  assert.equal(spies.apiLogs.length, 1);
  assert.equal(spies.apiLogs[0]!.errorCode, "speech_unavailable");
});

check("speech switch off: owner and admin still reach Azure", async () => {
  for (const viewer of [VIEWERS.teacher!, VIEWERS.admin!]) {
    const { deps, spies } = makeFakeDeps({ viewer, store: switchedStore });
    const res = await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", appId: SWITCHED }), deps);
    assert.equal(res.status, 200, viewer.role);
    assert.equal(spies.clientCalls.length, 1, viewer.role);
  }
});

check("speech switch: drafts are unaffected and never API-logged", async () => {
  const { deps, spies } = makeFakeDeps({ viewer: VIEWERS.teacher!, store: switchedStore });
  const res = await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", subject: "english" }), deps);
  assert.equal(res.status, 200);
  assert.equal(spies.apiLogs.length, 0);
});

check("status with appId: available false for the pupil, 404 when unreadable, unchanged without appId", async () => {
  const pupil = makeFakeDeps({ viewer: VIEWERS.student!, store: switchedStore }).deps;
  const withApp = (id: string) => new Request(`http://localhost/api/speech/status?appId=${id}`);
  const off = await handleSpeechStatus(withApp(SWITCHED), pupil);
  assert.equal(off.status, 200);
  assert.equal((await bodyJson(off)).available, false);
  const owner = makeFakeDeps({ viewer: VIEWERS.teacher!, store: switchedStore }).deps;
  assert.equal((await bodyJson(await handleSpeechStatus(withApp(SWITCHED), owner))).available, true);
  const missing = await handleSpeechStatus(withApp(MISSING_APP), pupil);
  assert.equal(missing.status, 404);
  assert.equal((await bodyJson(missing)).code, "not_found");
  const plain = await handleSpeechStatus(status(), pupil);
  assert.equal((await bodyJson(plain)).available, true);
});
