// Feature: azure-speech-teacher-apps, Property 3: SSML round trip and escaping
import assert from "node:assert/strict";
import fc from "fast-check";
import { DOMParser } from "@xmldom/xmldom";
import { CURATED_VOICES, SPEECH_LOCALES, TTS_RATES, type SpeechLocale, type TtsRate } from "@/lib/speech/catalog";
import { buildSsml, escapeXml } from "@/lib/speech/ssml";
import { parseTtsBody } from "@/lib/speech/validate";
import { prop } from "./harness";

const pieces = fc.oneof(
  fc.string({ unit: "grapheme", maxLength: 40 }),
  fc.constantFrom("&", "<", ">", '"', "'", "&amp;", "]]>", "<!--", "早晨", "你好嗎？", "😀", "👩‍🏫", "\t", "\n"),
);
const textArb = fc
  .array(pieces, { minLength: 1, maxLength: 12 })
  .map((a) => a.join(""))
  // The xmldom oracle normalizes CR, NEL and LINE SEPARATOR to LF, so those are
  // left out of the text comparison.
  .filter((t) => !/[\r\u0085\u2028]/.test(t) && parseTtsBody({ text: t, locale: "en-US" }).ok);

const input = fc.record({
  text: textArb,
  locale: fc.constantFrom(...SPEECH_LOCALES),
  voiceIndex: fc.option(fc.nat(2), { nil: undefined }),
  rate: fc.option(fc.constantFrom(...(Object.keys(TTS_RATES) as TtsRate[])), { nil: undefined }),
});

prop("P3 SSML parses and carries the trimmed text", input, ({ text, locale, voiceIndex, rate }) => {
  const voice = voiceIndex === undefined ? undefined : CURATED_VOICES[locale as SpeechLocale][voiceIndex]!.name;
  const parsed = parseTtsBody({ text, locale, voice, rate });
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  const ssml = buildSsml(parsed.value);
  const errors: string[] = [];
  const doc = new DOMParser({
    onError: (level: string, msg: string) => {
      if (level !== "warning") errors.push(msg);
    },
  }).parseFromString(ssml, "application/xml");
  assert.deepEqual(errors, []);
  const speak = doc.documentElement!;
  assert.equal(speak.nodeName, "speak");
  assert.equal(speak.getAttribute("xml:lang"), locale);
  const voiceEl = speak.getElementsByTagName("voice")[0]!;
  assert.equal(voiceEl.getAttribute("name"), voice ?? CURATED_VOICES[locale as SpeechLocale][0]!.name);
  assert.equal(voiceEl.textContent, text.trim());
  const prosody = voiceEl.getElementsByTagName("prosody")[0]!;
  assert.equal(prosody.getAttribute("rate"), TTS_RATES[rate ?? "normal"]);
});

prop("P3 escapeXml leaves no markup characters", fc.string({ unit: "grapheme", maxLength: 200 }), (s) => {
  const e = escapeXml(s);
  assert.ok(!/[<>"']/.test(e));
  for (const m of e.matchAll(/&/g)) {
    assert.match(e.slice(m.index), /^&(amp|lt|gt|quot|apos);/);
  }
});
