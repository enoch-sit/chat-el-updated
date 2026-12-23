// Feature: azure-speech-teacher-apps, Property 5: WAV encode and parse round trip
import assert from "node:assert/strict";
import fc from "fast-check";
import { audioTenths, encodeWav16kMono, parseWav } from "@/lib/speech/wav";
import { prop } from "./harness";

const special = fc.constantFrom(Number.NaN, Infinity, -Infinity, 2, -3, 1, -1, 0);
const sampleArb = fc.oneof(fc.float({ noDefaultInfinity: false }), special);

const samplesArb = fc
  .tuple(fc.integer({ min: 4800, max: 480_000 }), fc.array(sampleArb, { minLength: 1, maxLength: 64 }))
  .map(([length, pattern]) => {
    const s = new Float32Array(length);
    for (let i = 0; i < length; i++) s[i] = pattern[i % pattern.length]!;
    return s;
  });

const expected = (x: number) => (Number.isNaN(x) ? 0 : Math.round(Math.max(-1, Math.min(1, x)) * 32767) + 0); // + 0 turns -0 into 0

prop("P5 parseWav(encodeWav16kMono(samples)) round-trips", samplesArb, (samples) => {
  const r = parseWav(encodeWav16kMono(samples));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.pcm.length, samples.length * 2);
  assert.equal(r.durationSeconds, samples.length / 16000);
  const view = new DataView(r.pcm.buffer, r.pcm.byteOffset, r.pcm.byteLength);
  const step = Math.max(1, Math.floor(samples.length / 500));
  for (let i = 0; i < samples.length; i += step) {
    assert.equal(view.getInt16(i * 2, true), expected(samples[i]!));
  }
  assert.equal(audioTenths(r.dataBytes), Math.ceil(r.dataBytes / 3200));
});
