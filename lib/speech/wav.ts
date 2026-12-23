// WAV parsing (server validation) and encoding (browser recorder).
//
// Isomorphic: Uint8Array and DataView only, no Buffer. The format is fixed:
// RIFF WAVE, PCM, mono, 16 kHz, 16-bit, which short-audio STT and
// pronunciation assessment both accept.

import { SPEECH_LIMITS } from "@/lib/speech/catalog";

export const WAV_SAMPLE_RATE = 16_000;
/** 16 kHz x 2 bytes per sample. */
export const WAV_BYTES_PER_SECOND = 32_000;

export type WavCheck =
  | { ok: true; dataBytes: number; durationSeconds: number; pcm: Uint8Array }
  | { ok: false; status: 400 | 413; reason: "format" | "too_short" | "too_large" | "too_long" };

function ascii(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!);
}

export function parseWav(bytes: Uint8Array): WavCheck {
  if (bytes.length > SPEECH_LIMITS.audioMaxBytes) return { ok: false, status: 413, reason: "too_large" };
  const format = { ok: false as const, status: 400 as const, reason: "format" as const };
  if (bytes.length < 12 || ascii(bytes, 0) !== "RIFF" || ascii(bytes, 8) !== "WAVE") return format;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let fmt: { offset: number; size: number } | null = null;
  let data: { offset: number; size: number } | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    if (payload + size > bytes.length) return format;
    if (id === "fmt " && !fmt) fmt = { offset: payload, size };
    else if (id === "data" && !data) data = { offset: payload, size };
    offset = payload + size + (size % 2);
    if (fmt && data) break;
  }
  if (!fmt || !data || fmt.size < 16) return format;

  const audioFormat = view.getUint16(fmt.offset, true);
  const channels = view.getUint16(fmt.offset + 2, true);
  const sampleRate = view.getUint32(fmt.offset + 4, true);
  const byteRate = view.getUint32(fmt.offset + 8, true);
  const blockAlign = view.getUint16(fmt.offset + 12, true);
  const bitsPerSample = view.getUint16(fmt.offset + 14, true);
  if (
    audioFormat !== 1 ||
    channels !== 1 ||
    sampleRate !== WAV_SAMPLE_RATE ||
    bitsPerSample !== 16 ||
    blockAlign !== 2 ||
    byteRate !== WAV_BYTES_PER_SECOND
  ) {
    return format;
  }

  const durationSeconds = data.size / WAV_BYTES_PER_SECOND;
  if (durationSeconds > SPEECH_LIMITS.audioMaxSeconds) return { ok: false, status: 413, reason: "too_long" };
  if (durationSeconds < SPEECH_LIMITS.audioMinSeconds) return { ok: false, status: 400, reason: "too_short" };
  return {
    ok: true,
    dataBytes: data.size,
    durationSeconds,
    pcm: bytes.subarray(data.offset, data.offset + data.size),
  };
}

/** Canonical 44-byte header + Int16 LE samples. Samples are clamped to [-1, 1]; NaN is 0. */
export function encodeWav16kMono(samples: Float32Array): Uint8Array {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const writeAscii = (offset: number, s: string) => {
    for (let i = 0; i < 4; i++) out[offset + i] = s.charCodeAt(i);
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, WAV_SAMPLE_RATE, true);
  view.setUint32(28, WAV_BYTES_PER_SECOND, true);
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, sampleToInt16(samples[i]!), true);
  }
  return out;
}

export function sampleToInt16(s: number): number {
  if (Number.isNaN(s)) return 0;
  const c = Math.max(-1, Math.min(1, s));
  return Math.round(c * 32767);
}

/** Tenths of a second, integer math (3,200 bytes = 0.1 s). */
export function audioTenths(dataBytes: number): number {
  return Math.ceil(dataBytes / 3200);
}
