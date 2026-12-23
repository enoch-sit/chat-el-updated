// Feature: azure-speech-teacher-apps, Property 7: Pronunciation-Assessment header round trip
import assert from "node:assert/strict";
import fc from "fast-check";
import { buildPronunciationHeader, decodePronunciationHeader } from "@/lib/speech/pa-header";
import { isValidReferenceText } from "@/lib/speech/validate";
import { prop } from "./harness";

const textArb = fc
  .array(fc.oneof(fc.string({ unit: "grapheme", maxLength: 30 }), fc.constantFrom('"', "\\", "早晨", "😀", "\n")), {
    minLength: 1,
    maxLength: 10,
  })
  .map((a) => a.join(""))
  .filter(isValidReferenceText);

prop("P7 header decodes to the reference text and fixed options", textArb, (text) => {
  const header = buildPronunciationHeader(text);
  assert.match(header, /^[A-Za-z0-9+/]*={0,2}$/);
  assert.deepEqual(decodePronunciationHeader(header), {
    ReferenceText: text,
    GradingSystem: "HundredMark",
    Granularity: "Word",
    Dimension: "Comprehensive",
    EnableMiscue: true,
  });
});
