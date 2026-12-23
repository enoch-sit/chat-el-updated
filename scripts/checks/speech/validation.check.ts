// Feature: azure-speech-teacher-apps, Property 2: Request fields are accepted exactly when they meet the allowlists and limits
import assert from "node:assert/strict";
import fc from "fast-check";
import { CURATED_VOICES, PRONUNCIATION_LOCALES, SPEECH_LOCALES, TTS_RATES } from "@/lib/speech/catalog";
import { handleSpeechPronunciation, handleSpeechRecognize, handleSpeechTts } from "@/lib/speech/handlers";
import { XML_INVALID_CHARS } from "@/lib/speech/validate";
import { audioRequest, bodyJson, makeFakeDeps, ttsRequest } from "./fakes";
import { propAsync } from "./harness";

const ALL_VOICES = Object.values(CURATED_VOICES).flatMap((v) => v.map((x) => x.name));

const textArb = (limit: number) =>
  fc.oneof(
    fc.constant(""),
    fc.constant("   "),
    fc.constant("a"),
    fc.constant("x".repeat(limit)),
    fc.constant("x".repeat(limit + 1)),
    fc.constant(" " + "y".repeat(limit) + " "),
    fc.constant("bad\u0001char"),
    fc.constant("lone \uD800 surrogate"),
    fc.constant("tab\tand\nnewline 😀"),
    fc.string({ maxLength: 60 }),
  );
const localeArb = fc.oneof(fc.constantFrom(...SPEECH_LOCALES), fc.constantFrom("en-GB", "yue", "", "EN-US"), fc.string({ maxLength: 6 }));
const opt = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });

const textOk = (t: string, limit: number) => {
  const s = t.trim();
  return s.length >= 1 && s.length <= limit && !XML_INVALID_CHARS.test(s);
};

propAsync(
  "P2 tts body accepted exactly when every field rule holds",
  fc.record({
    text: textArb(1000),
    locale: localeArb,
    voice: opt(fc.oneof(fc.constantFrom(...ALL_VOICES), fc.string({ maxLength: 10 }))),
    rate: opt(fc.oneof(fc.constantFrom(...Object.keys(TTS_RATES)), fc.string({ maxLength: 6 }))),
    ssml: opt(fc.oneof(fc.constant("<speak/>"), fc.constant(""))),
  }),
  async (b) => {
    const { deps, spies } = makeFakeDeps();
    const body: Record<string, unknown> = { text: b.text, locale: b.locale, subject: "english" };
    if (b.voice !== undefined) body.voice = b.voice;
    if (b.rate !== undefined) body.rate = b.rate;
    if (b.ssml !== undefined) body.ssml = b.ssml;
    const res = await handleSpeechTts(ttsRequest(body), deps);
    const localeOk = (SPEECH_LOCALES as readonly string[]).includes(b.locale);
    const ok =
      textOk(b.text, 1000) &&
      localeOk &&
      (b.voice === undefined || (localeOk && CURATED_VOICES[b.locale as "en-US"].some((v) => v.name === b.voice))) &&
      (b.rate === undefined || Object.prototype.hasOwnProperty.call(TTS_RATES, b.rate)) &&
      b.ssml === undefined;
    if (ok) {
      assert.equal(res.status, 200);
    } else {
      assert.equal(res.status, 400);
      assert.equal((await bodyJson(res)).code, "validation");
      assert.equal(spies.clientCalls.length, 0);
    }
  },
);

propAsync("P2 recognize locale rule", localeArb, async (locale) => {
  const { deps, spies } = makeFakeDeps();
  const res = await handleSpeechRecognize(audioRequest("recognize", { locale, subject: "english" }), deps);
  if ((SPEECH_LOCALES as readonly string[]).includes(locale)) assert.equal(res.status, 200);
  else {
    assert.equal(res.status, 400);
    assert.equal((await bodyJson(res)).code, "validation");
    assert.equal(spies.clientCalls.length, 0);
  }
});

propAsync("P2 pronunciation referenceText and locale rules", fc.record({ text: textArb(500), locale: localeArb }), async ({ text, locale }) => {
  const { deps, spies } = makeFakeDeps();
  const res = await handleSpeechPronunciation(audioRequest("pronunciation", { locale, referenceText: text, subject: "english" }), deps);
  // Form fields travel as USV strings, so a lone surrogate arrives as U+FFFD.
  const sent = text.toWellFormed().trim();
  const ok = sent.length >= 1 && sent.length <= 500 && (PRONUNCIATION_LOCALES as readonly string[]).includes(locale);
  if (ok) assert.equal(res.status, 200);
  else {
    assert.equal(res.status, 400);
    assert.equal((await bodyJson(res)).code, "validation");
    assert.equal(spies.clientCalls.length, 0);
  }
});
