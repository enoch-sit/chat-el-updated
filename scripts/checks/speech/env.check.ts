// Feature: azure-speech-teacher-apps, Property 1: Speech configuration availability and endpoints
import assert from "node:assert/strict";
import fc from "fast-check";
import { parseSpeechEnv } from "@/lib/speech/env";
import { check, fakeKey, prop, hexString } from "./harness";

const quiet = () => {};
const REGION = /^[a-z0-9]+$/;

const optString = (arb: fc.Arbitrary<string>) => fc.option(arb, { nil: undefined });
const envArb = fc.record({
  AZURE_SPEECH_KEY: optString(fc.oneof(fc.constant(""), fc.constant("   "), hexString(1, 40), fc.string())),
  AZURE_SPEECH_REGION: optString(
    fc.oneof(fc.stringMatching(/^[a-z0-9]{1,12}$/), fc.constant(" eastasia "), fc.constant("East Asia"), fc.string()),
  ),
  AZURE_SPEECH_ENDPOINT: optString(
    fc.oneof(
      fc.constant("https://custom.example.com/cognitiveservices/v1"),
      fc.constant("http://insecure.example.com/cognitiveservices/v1"),
      fc.constant("https://eastasia.api.cognitive.microsoft.com/"),
      fc.constant(""),
      fc.string(),
    ),
  ),
});

prop("P1 availability and endpoints", envArb, (env) => {
  const c = parseSpeechEnv(env, quiet);
  const key = env.AZURE_SPEECH_KEY?.trim() ?? "";
  const region = env.AZURE_SPEECH_REGION?.trim() ?? "";
  const expected = key !== "" && REGION.test(region);
  assert.equal(c.available, expected);
  if (!expected) {
    assert.equal(c.key, null);
    assert.equal(c.region, null);
    assert.equal(c.ttsEndpoint, null);
    assert.equal(c.sttEndpoint, null);
    return;
  }
  assert.equal(c.key, key);
  assert.equal(c.region, region);
  assert.equal(c.sttEndpoint, `https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1`);
  const configured = env.AZURE_SPEECH_ENDPOINT?.trim() ?? "";
  // A configured endpoint is used for TTS only when it is an https TTS path
  // (a generic cognitive endpoint cannot synthesize).
  const usable = configured.startsWith("https://") && /\/cognitiveservices\/v1\/?$/.test(safePath(configured));
  assert.equal(c.ttsEndpoint, usable ? configured : `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`);
});

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

check("config JSON never carries the key", () => {
  const key = fakeKey();
  const c = parseSpeechEnv({ AZURE_SPEECH_KEY: key, AZURE_SPEECH_REGION: "eastasia" }, quiet);
  assert.equal(c.available, true);
  assert.ok(!JSON.stringify(c).includes(key));
  assert.ok(!JSON.stringify({ wrapped: c }).includes(key));
  assert.ok(!Object.keys(c).includes("key"));
  assert.deepEqual(JSON.parse(JSON.stringify(c)), { available: true, region: "eastasia" });
});

check("warning names the variable only", () => {
  const messages: string[] = [];
  const secret = "https://" + fakeKey() + ".example.com/other";
  parseSpeechEnv({ AZURE_SPEECH_KEY: fakeKey(), AZURE_SPEECH_REGION: "eastasia", AZURE_SPEECH_ENDPOINT: secret }, (m) =>
    messages.push(m),
  );
  assert.equal(messages.length, 1);
  assert.ok(messages[0]!.includes("AZURE_SPEECH_ENDPOINT"));
  assert.ok(!messages[0]!.includes(secret));
});
