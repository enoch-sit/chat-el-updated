// Bridge pure functions.
// Feature: azure-speech-teacher-apps, Property 12: Bridge message validation
// Feature: azure-speech-teacher-apps, Property 13: Bridge requests use the Workspace's app and subject
// Feature: azure-speech-teacher-apps, Property 14: Results sent to the iframe contain only documented fields
// Feature: azure-speech-teacher-apps, Property 16: maxSeconds clamping (clampMaxSeconds side)
import assert from "node:assert/strict";
import fc from "fast-check";
import { CURATED_VOICES, PRONUNCIATION_LOCALES, SPEECH_LOCALES, TTS_RATES } from "@/lib/speech/catalog";
import {
  buildSpeechApiRequest,
  clampMaxSeconds,
  mapApiError,
  parseSpeechRequestMessage,
  projectSpeechResult,
  SPEECH_ACTIONS,
} from "@/lib/speech/protocol";
import { isValidReferenceText, isValidTtsText } from "@/lib/speech/validate";
import { ALL_SUBJECTS } from "./fakes";
import { check, prop } from "./harness";

const reqIdArb = fc.oneof(
  fc.constant(""),
  fc.string({ minLength: 1, maxLength: 1 }),
  fc.string({ minLength: 64, maxLength: 64 }),
  fc.string({ minLength: 65, maxLength: 70 }),
  fc.string({ minLength: 1, maxLength: 20 }),
  fc.integer(),
  fc.constant(null),
);
const actionArb = fc.oneof(fc.constantFrom(...SPEECH_ACTIONS), fc.string({ maxLength: 8 }));
const payloadArb = fc.oneof(
  fc.record(
    {
      text: fc.oneof(fc.constant("Hello"), fc.constant(""), fc.constant("x".repeat(1001)), fc.string({ maxLength: 20 })),
      locale: fc.oneof(fc.constantFrom(...SPEECH_LOCALES), fc.string({ maxLength: 5 })),
      voice: fc.option(fc.oneof(fc.constantFrom("en-US-GuyNeural", "zh-HK-WanLungNeural"), fc.string({ maxLength: 5 })), { nil: undefined }),
      rate: fc.option(fc.oneof(fc.constantFrom("slow", "fast"), fc.string({ maxLength: 4 })), { nil: undefined }),
      referenceText: fc.oneof(fc.constant("Good morning."), fc.constant(""), fc.constant("y".repeat(501))),
      maxSeconds: fc.anything(),
      appId: fc.string(),
      subject: fc.string(),
    },
    { requiredKeys: [] },
  ),
  fc.anything(),
);
const messageArb = fc.oneof(
  fc.anything(),
  fc.record({ type: fc.oneof(fc.constant("chatel-speech"), fc.string()), requestId: reqIdArb, action: actionArb, payload: payloadArb }),
);

function expectedValid(m: unknown): boolean {
  if (!m || typeof m !== "object" || Array.isArray(m)) return false;
  const d = m as Record<string, unknown>;
  if (d.type !== "chatel-speech") return false;
  if (typeof d.requestId !== "string" || d.requestId.length < 1 || d.requestId.length > 64) return false;
  if (!(SPEECH_ACTIONS as readonly unknown[]).includes(d.action)) return false;
  const p = d.payload;
  if (!p || typeof p !== "object" || Array.isArray(p)) return false;
  const q = p as Record<string, unknown>;
  const localeOk = (SPEECH_LOCALES as readonly unknown[]).includes(q.locale);
  switch (d.action) {
    case "status":
    case "stop":
      return true;
    case "speak":
      return (
        isValidTtsText(q.text) &&
        localeOk &&
        (q.voice === undefined || q.voice === null || CURATED_VOICES[q.locale as "en-US"].some((v) => v.name === q.voice)) &&
        (q.rate === undefined || q.rate === null || (typeof q.rate === "string" && Object.prototype.hasOwnProperty.call(TTS_RATES, q.rate)))
      );
    case "recognize":
      return localeOk;
    case "assess":
      return isValidReferenceText(q.referenceText) && (PRONUNCIATION_LOCALES as readonly unknown[]).includes(q.locale);
  }
  return false;
}

prop("P12 message accepted iff well-formed", messageArb, (m) => {
  const r = parseSpeechRequestMessage(m);
  assert.equal(r.ok, expectedValid(m));
  if (!r.ok) {
    const d = m as Record<string, unknown> | null;
    const usable =
      !!d && typeof d === "object" && d.type === "chatel-speech" && typeof d.requestId === "string" && d.requestId.length >= 1 && d.requestId.length <= 64;
    assert.equal(r.requestId, usable ? d!.requestId : null);
  }
}, { numRuns: 500 });

const validMessageArb = fc
  .record({
    action: fc.constantFrom("speak", "recognize", "assess" as const),
    locale: fc.constantFrom(...SPEECH_LOCALES),
    payloadAppId: fc.string(),
    payloadSubject: fc.string(),
    ctxAppId: fc.option(fc.string({ minLength: 1, maxLength: 24 }), { nil: null }),
    ctxSubject: fc.constantFrom(...ALL_SUBJECTS),
  })
  .map((x) => ({
    ...x,
    message: {
      type: "chatel-speech",
      requestId: "r1",
      action: x.action,
      payload: {
        text: "Hello",
        referenceText: "Hello",
        locale: x.action === "assess" ? "en-US" : x.locale,
        appId: x.payloadAppId,
        subject: x.payloadSubject,
      },
    },
  }));

prop("P13 appId and subject come only from the Workspace", validMessageArb, (x) => {
  const parsed = parseSpeechRequestMessage(x.message);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  const req = buildSpeechApiRequest(parsed.message, { appId: x.ctxAppId, subject: x.ctxSubject })!;
  const carried = "json" in req ? (req.json as unknown as Record<string, unknown>) : req.fields;
  if (x.ctxAppId) {
    assert.equal(carried.appId, x.ctxAppId);
    assert.ok(!("subject" in carried));
  } else {
    assert.ok(!("appId" in carried));
    assert.equal(carried.subject, x.ctxSubject);
  }
});

const DOC = {
  recognize: ["text", "durationSeconds", "noMatch"],
  assess: ["recognizedText", "accuracyScore", "fluencyScore", "completenessScore", "pronunciationScore", "words", "durationSeconds", "noMatch"],
};
const extraArb = fc.dictionary(fc.constantFrom("token", "key", "headers", "Set-Cookie", "x", "__proto__x"), fc.constant("SECRETVALUE"));

prop(
  "P14 projection keeps only documented fields",
  fc.record({ action: fc.constantFrom("recognize", "assess" as const), extra: extraArb, wordExtra: extraArb, noMatch: fc.boolean() }),
  ({ action, extra, wordExtra, noMatch }) => {
    const json = {
      ...extra,
      text: "t",
      recognizedText: "t",
      accuracyScore: 1,
      fluencyScore: 2,
      completenessScore: 3,
      pronunciationScore: 4,
      durationSeconds: 1.5,
      words: [{ word: "w", accuracyScore: 5, errorType: "None", ...wordExtra }],
      ...(noMatch ? { noMatch: true } : {}),
    };
    const out = projectSpeechResult(action, json) as unknown as Record<string, unknown>;
    for (const k of Object.keys(out)) assert.ok(DOC[action].includes(k), k);
    if (action === "assess") {
      for (const w of out.words as Record<string, unknown>[]) assert.deepEqual(Object.keys(w).sort(), ["accuracyScore", "errorType", "word"]);
    }
    assert.ok(!JSON.stringify(out).includes("SECRETVALUE"));
  },
);

prop(
  "P16 clampMaxSeconds is an integer 1..30, 15 by default, identity on 1..30",
  fc.oneof(fc.double(), fc.integer(), fc.string(), fc.constant(null), fc.constant(undefined), fc.constant(""), fc.constant(Infinity)),
  (v) => {
    const n = clampMaxSeconds(v);
    assert.ok(Number.isInteger(n) && n >= 1 && n <= 30);
    if (v === undefined || v === null || v === "") assert.equal(n, 15);
    if (typeof v === "number" && !Number.isFinite(v)) assert.equal(n, 15);
    if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 30) assert.equal(n, v);
  },
);

check("mapApiError table", () => {
  assert.equal(mapApiError({ status: 0, type: "opaqueredirect" }), "unauthorized");
  assert.equal(mapApiError({ status: 401 }), "unauthorized");
  assert.equal(mapApiError({ status: 403 }), "forbidden");
  assert.equal(mapApiError({ status: 403, code: "speech_unavailable" }), "speech_unavailable", "per-app speech switch");
  assert.equal(mapApiError({ status: 403, code: "forbidden" }), "forbidden");
  assert.equal(mapApiError({ status: 404, code: "not_found" }), "forbidden");
  assert.equal(mapApiError({ status: 400 }), "validation");
  assert.equal(mapApiError({ status: 413 }), "too_large");
  assert.equal(mapApiError({ status: 429, code: "quota_exceeded" }), "quota_exceeded");
  assert.equal(mapApiError({ status: 429, code: "rate_limited" }), "rate_limited");
  assert.equal(mapApiError({ status: 503 }), "speech_unavailable");
  for (const s of [500, 502, 504]) assert.equal(mapApiError({ status: s }), "speech_failed");
  assert.deepEqual([...PRONUNCIATION_LOCALES], ["en-US"]);
});
