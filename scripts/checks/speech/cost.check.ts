// Feature: azure-speech-teacher-apps, Property 18: Speech cost estimate is additive and honest about missing rates
import assert from "node:assert/strict";
import fc from "fast-check";
import { estimateSpeechCost, SPEECH_PRICING, speechRatesConfigured, type SpeechPricing } from "@/lib/speech/cost";
import { check, prop } from "./harness";

const amount = fc.double({ min: 0, max: 1e7, noNaN: true });
const totals = fc.record({ ttsCharacters: amount, recognitionSeconds: amount, pronunciationSeconds: amount });
const rate = fc.double({ min: 0, max: 1000, noNaN: true });
const pricing: fc.Arbitrary<SpeechPricing> = fc.record({
  ttsUsdPerMillionChars: rate,
  recognitionUsdPerAudioHour: rate,
  pronunciationUsdPerAudioHour: rate,
  lastChecked: fc.constant("2026-12-22"),
});

prop("P18 additive and non-negative with all rates set", fc.tuple(totals, totals, pricing), ([a, b, p]) => {
  const sum = {
    ttsCharacters: a.ttsCharacters + b.ttsCharacters,
    recognitionSeconds: a.recognitionSeconds + b.recognitionSeconds,
    pronunciationSeconds: a.pronunciationSeconds + b.pronunciationSeconds,
  };
  const ea = estimateSpeechCost(a, p)!;
  const eb = estimateSpeechCost(b, p)!;
  const es = estimateSpeechCost(sum, p)!;
  assert.ok(es >= 0);
  assert.ok(Math.abs(es - (ea + eb)) <= 1e-9 * Math.max(1, Math.abs(es)));
});

prop(
  "P18 null when a needed rate is missing",
  fc.tuple(totals, pricing, fc.constantFrom("ttsUsdPerMillionChars", "recognitionUsdPerAudioHour", "pronunciationUsdPerAudioHour")),
  ([t, p, missing]) => {
    const priced = { ...p, [missing]: null } as SpeechPricing;
    const field = { ttsUsdPerMillionChars: "ttsCharacters", recognitionUsdPerAudioHour: "recognitionSeconds", pronunciationUsdPerAudioHour: "pronunciationSeconds" }[missing] as keyof typeof t;
    if (t[field] > 0) assert.equal(estimateSpeechCost(t, priced), null);
  },
);

check("shipped pricing has no invented rates", () => {
  assert.equal(speechRatesConfigured(SPEECH_PRICING), false);
  assert.equal(SPEECH_PRICING.lastChecked, null);
  assert.equal(estimateSpeechCost({ ttsCharacters: 10, recognitionSeconds: 0, pronunciationSeconds: 0 }), null);
  assert.equal(estimateSpeechCost({ ttsCharacters: 0, recognitionSeconds: 0, pronunciationSeconds: 0 }), 0);
});
