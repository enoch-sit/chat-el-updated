// Feature: azure-speech-teacher-apps, Property 6: Azure response normalization
import assert from "node:assert/strict";
import fc from "fast-check";
import { MAX_WORDS, normalizePronunciation, normalizeRecognition } from "@/lib/speech/azure-parse";
import { prop } from "./harness";

const statusArb = fc.oneof(
  fc.constantFrom("Success", "NoMatch", "InitialSilenceTimeout", "BabbleTimeout", "Error"),
  fc.string(),
);
const scoreArb = fc.oneof(fc.double(), fc.integer({ min: -50, max: 150 }), fc.constant(Number.NaN), fc.string(), fc.anything());
const scores = fc.record(
  { AccuracyScore: scoreArb, FluencyScore: scoreArb, CompletenessScore: scoreArb, PronScore: scoreArb },
  { requiredKeys: [] },
);
const wordArb = fc.tuple(fc.string(), scoreArb, fc.oneof(fc.constantFrom("None", "Omission", "Insertion", "Mispronunciation"), fc.string()), fc.boolean())
  .map(([Word, AccuracyScore, ErrorType, nested]) =>
    nested ? { Word, PronunciationAssessment: { AccuracyScore, ErrorType } } : { Word, AccuracyScore, ErrorType });

const responseArb = fc.tuple(statusArb, fc.option(fc.string(), { nil: undefined }), scores, fc.boolean(), fc.array(wordArb, { maxLength: 30 }))
  .map(([RecognitionStatus, DisplayText, s, nested, Words]) => ({
    RecognitionStatus,
    ...(DisplayText === undefined ? {} : { DisplayText }),
    NBest: [nested ? { Display: "d", PronunciationAssessment: s, Words } : { Display: "d", ...s, Words }],
  }));

const inRange = (n: number) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
const ERROR_TYPES = ["None", "Omission", "Insertion", "Mispronunciation"];

prop("P6 recognition status mapping", fc.oneof(responseArb, fc.anything()), (raw) => {
  const r = normalizeRecognition(raw);
  const status = (raw as { RecognitionStatus?: unknown } | null)?.RecognitionStatus;
  const isObj = !!raw && typeof raw === "object" && !Array.isArray(raw);
  if (isObj && status === "Success") {
    assert.equal(r.status, "ok");
    const display = (raw as { DisplayText?: string }).DisplayText;
    if (r.status === "ok") assert.equal(r.text, display ?? "d");
  } else if (isObj && ["NoMatch", "InitialSilenceTimeout", "BabbleTimeout"].includes(status as string)) {
    assert.equal(r.status, "noMatch");
  } else {
    assert.equal(r.status, "error");
  }
});

prop("P6 pronunciation scores clamped, error types known, word order kept", responseArb, (raw) => {
  const r = normalizePronunciation({ ...raw, RecognitionStatus: "Success" });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const res = r.result;
  for (const n of [res.accuracyScore, res.fluencyScore, res.completenessScore, res.pronunciationScore]) assert.ok(inRange(n));
  const input = raw.NBest[0]!.Words;
  assert.equal(res.words.length, Math.min(input.length, MAX_WORDS));
  res.words.forEach((w, i) => {
    assert.ok(inRange(w.accuracyScore));
    assert.ok(ERROR_TYPES.includes(w.errorType));
    assert.equal(w.word, input[i]!.Word);
  });
});
