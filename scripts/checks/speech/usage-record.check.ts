// Feature: azure-speech-teacher-apps, Property 17: Usage records hold the right units and no content
import assert from "node:assert/strict";
import fc from "fast-check";
import { CURATED_VOICES, SPEECH_LOCALES } from "@/lib/speech/catalog";
import { buildSpeechUsageRecord, type SpeechUsageInput } from "@/lib/speech/usage-record";
import { ALL_SUBJECTS } from "./fakes";
import { prop, hexString } from "./harness";

const FIELDS = [
  "userId", "username", "displayName", "role", "schoolId", "schoolName", "subject", "topic", "appId",
  "operation", "locale", "voice", "characters", "audioSeconds", "endpoint",
].sort();

const sentinel = hexString(12, 12).map((h) => `SENTINEL${h}`);
const inputArb = fc.record({
  op: fc.constantFrom("tts", "recognize", "pronunciation" as const),
  subject: fc.constantFrom(...ALL_SUBJECTS),
  appId: fc.option(hexString(24, 24), { nil: null }),
  locale: fc.constantFrom(...SPEECH_LOCALES),
  textLen: fc.integer({ min: 0, max: 980 }),
  token: sentinel,
  dataBytes: fc.integer({ min: 9600, max: 960_000 }),
});

prop("P17 units and no content", inputArb, ({ op, subject, appId, locale, textLen, token, dataBytes }) => {
  const text = token + "x".repeat(textLen);
  const input: SpeechUsageInput =
    op === "tts"
      ? { subject, appId, operation: "tts", locale, voice: CURATED_VOICES[locale][0]!.name, text, endpoint: "/api/speech/tts" }
      : {
          subject,
          appId,
          operation: op,
          locale,
          audioDataBytes: dataBytes,
          endpoint: op === "recognize" ? "/api/speech/recognize" : "/api/speech/pronunciation",
        };
  const record = buildSpeechUsageRecord(
    { userId: "u1", username: "teacher" },
    { displayName: "T", role: "teacher", schoolId: "s1", schoolName: "School" },
    input,
  );
  assert.deepEqual(Object.keys(record).sort(), FIELDS);
  assert.equal(record.topic, "custom-tools");
  assert.equal(record.appId, appId);
  if (op === "tts") {
    assert.equal(record.characters, text.length);
    assert.equal(record.audioSeconds, 0);
  } else {
    assert.equal(record.characters, 0);
    assert.equal(record.audioSeconds, Math.ceil(dataBytes / 3200) / 10);
    assert.equal(record.voice, null);
  }
  assert.ok(!JSON.stringify(record).includes(token));
});
