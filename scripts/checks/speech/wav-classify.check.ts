// Feature: azure-speech-teacher-apps, Property 4: WAV classification
import assert from "node:assert/strict";
import fc from "fast-check";
import { parseWav } from "@/lib/speech/wav";
import { check, prop } from "./harness";

interface WavSpec {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bits: number;
  blockAlign: number;
  byteRate: number;
  dataBytes: number;
  extraChunk: boolean;
  truncate: number;
}

function build(spec: WavSpec): Uint8Array {
  const extra = spec.extraChunk ? 8 + 5 + 1 : 0; // "LIST" chunk with odd size + pad
  const total = 12 + 24 + extra + 8 + spec.dataBytes;
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  const w = (o: number, s: string) => {
    for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i);
  };
  w(0, "RIFF");
  v.setUint32(4, total - 8, true);
  w(8, "WAVE");
  let o = 12;
  if (spec.extraChunk) {
    w(o, "LIST");
    v.setUint32(o + 4, 5, true);
    o += 8 + 5 + 1;
  }
  w(o, "fmt ");
  v.setUint32(o + 4, 16, true);
  v.setUint16(o + 8, spec.audioFormat, true);
  v.setUint16(o + 10, spec.channels, true);
  v.setUint32(o + 12, spec.sampleRate, true);
  v.setUint32(o + 16, spec.byteRate, true);
  v.setUint16(o + 20, spec.blockAlign, true);
  v.setUint16(o + 22, spec.bits, true);
  o += 24;
  w(o, "data");
  v.setUint32(o + 4, spec.dataBytes, true);
  return spec.truncate > 0 ? out.subarray(0, Math.max(0, total - spec.truncate)) : out;
}

const good: WavSpec = {
  audioFormat: 1,
  channels: 1,
  sampleRate: 16000,
  bits: 16,
  blockAlign: 2,
  byteRate: 32000,
  dataBytes: 32000,
  extraChunk: false,
  truncate: 0,
};

const dataBytesArb = fc.oneof(
  fc.integer({ min: 0, max: 20_000 }),
  fc.integer({ min: 9_500, max: 9_700 }),
  fc.integer({ min: 959_900, max: 960_100 }),
  fc.integer({ min: 1_048_400, max: 1_048_600 }),
);

const specArb: fc.Arbitrary<WavSpec> = fc.record({
  audioFormat: fc.oneof(fc.constant(1), fc.constant(3), fc.nat(5)),
  channels: fc.oneof(fc.constant(1), fc.constant(2)),
  sampleRate: fc.oneof(fc.constant(16000), fc.constant(44100), fc.constant(8000)),
  bits: fc.oneof(fc.constant(16), fc.constant(8), fc.constant(24)),
  blockAlign: fc.oneof(fc.constant(2), fc.constant(4)),
  byteRate: fc.oneof(fc.constant(32000), fc.constant(64000)),
  dataBytes: dataBytesArb,
  extraChunk: fc.boolean(),
  truncate: fc.oneof(fc.constant(0), fc.constant(0), fc.integer({ min: 1, max: 40 })),
});

prop("P4 parseWav accepts exactly 16 kHz mono 16-bit PCM of 0.3-30 s within 1 MiB", specArb, (spec) => {
  const bytes = build(spec);
  const r = parseWav(bytes);
  const formatOk =
    spec.audioFormat === 1 &&
    spec.channels === 1 &&
    spec.sampleRate === 16000 &&
    spec.bits === 16 &&
    spec.blockAlign === 2 &&
    spec.byteRate === 32000 &&
    spec.truncate === 0;
  const seconds = spec.dataBytes / 32000;
  if (bytes.length > 1_048_576) {
    assert.deepEqual(r.ok ? "ok" : [r.status, r.reason], [413, "too_large"]);
  } else if (!formatOk) {
    assert.ok(!r.ok && r.status === 400);
  } else if (seconds > 30) {
    assert.ok(!r.ok && r.status === 413);
  } else if (seconds < 0.3) {
    assert.ok(!r.ok && r.status === 400);
  } else {
    assert.ok(r.ok);
    if (r.ok) assert.equal(r.dataBytes, spec.dataBytes);
  }
}, { numRuns: 300 });

prop("P4 random bytes are never accepted unless they form a valid WAV", fc.uint8Array({ maxLength: 2000 }), (bytes) => {
  const r = parseWav(bytes);
  if (r.ok) assert.ok(String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF");
  else assert.ok(r.status === 400 || r.status === 413);
});

check("P4 examples: 1 s ok, 0.2 s too short, 31 s too long, not RIFF", () => {
  assert.ok(parseWav(build(good)).ok);
  const short = parseWav(build({ ...good, dataBytes: 6400 }));
  assert.ok(!short.ok && short.status === 400 && short.reason === "too_short");
  const long = parseWav(build({ ...good, dataBytes: 31 * 32000 }));
  assert.ok(!long.ok && long.status === 413 && long.reason === "too_long");
  assert.ok(!parseWav(new TextEncoder().encode("not a wav file at all")).ok);
  assert.ok(parseWav(build({ ...good, extraChunk: true })).ok);
});
