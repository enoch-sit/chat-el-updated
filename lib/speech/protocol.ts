// Message protocol between the speech shim (inside the app iframe) and the
// parent-page bridge, plus the bridge's pure helpers. Client-safe: no
// server-only, no models, no environment reads.

import { SPEECH_LIMITS, type SpeechLocale, type TtsRate } from "./catalog";
import type { AssessWord } from "./azure-parse";
import {
  isCuratedVoice,
  isPronunciationLocale,
  isSpeechLocale,
  isTtsRate,
  isValidReferenceText,
  isValidTtsText,
} from "./validate";
import type { SubjectValue } from "../subjects";

export type SpeechAction = "status" | "speak" | "stop" | "recognize" | "assess";
export const SPEECH_ACTIONS: readonly SpeechAction[] = ["status", "speak", "stop", "recognize", "assess"];

export const SPEECH_ERROR_CODES = [
  "speech_unavailable",
  "unauthorized",
  "forbidden",
  "validation",
  "too_large",
  "rate_limited",
  "quota_exceeded",
  "speech_failed",
  "microphone_denied",
  "cancelled",
  "timeout",
] as const;
export type SpeechErrorCode = (typeof SPEECH_ERROR_CODES)[number];

export interface SpeakPayload {
  text: string;
  locale: SpeechLocale;
  voice?: string;
  rate?: TtsRate;
}
export interface RecognizePayload {
  locale: SpeechLocale;
  maxSeconds: number;
}
export interface AssessPayload {
  referenceText: string;
  locale: SpeechLocale;
  maxSeconds: number;
}

export type SpeechRequestMessage =
  | { type: "chatel-speech"; requestId: string; action: "status" | "stop"; payload: Record<string, never> }
  | { type: "chatel-speech"; requestId: string; action: "speak"; payload: SpeakPayload }
  | { type: "chatel-speech"; requestId: string; action: "recognize"; payload: RecognizePayload }
  | { type: "chatel-speech"; requestId: string; action: "assess"; payload: AssessPayload };

export type SpeechResultMessage =
  | { type: "chatel-speech-result"; requestId: string; ok: true; result: unknown }
  | { type: "chatel-speech-result"; requestId: string; ok: false; error: { code: SpeechErrorCode; message: string } };

/** JSON body of POST /api/speech/tts. */
export interface TtsBody {
  text: string;
  locale: SpeechLocale;
  voice?: string;
  rate?: TtsRate;
  appId?: string;
  subject?: SubjectValue;
}

export interface RecognizeResult {
  text: string;
  durationSeconds: number;
  noMatch?: true;
}

export interface AssessResult {
  recognizedText: string;
  accuracyScore: number;
  fluencyScore: number;
  completenessScore: number;
  pronunciationScore: number;
  words: AssessWord[];
  durationSeconds: number;
  noMatch?: true;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Integer 1..30; 15 for undefined, null, "" and non-finite values. */
export function clampMaxSeconds(v: unknown): number {
  if (v === undefined || v === null || v === "") return SPEECH_LIMITS.recordDefaultSeconds;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return SPEECH_LIMITS.recordDefaultSeconds;
  return Math.min(SPEECH_LIMITS.recordMaxSeconds, Math.max(SPEECH_LIMITS.recordMinSeconds, n));
}

/**
 * Accept only well-formed requests. A message with the right type and a usable
 * requestId but bad content returns that requestId so the bridge can reply
 * `validation`; anything else returns requestId null and is dropped.
 * Any appId / subject in the payload is ignored.
 */
export function parseSpeechRequestMessage(
  data: unknown,
): { ok: true; message: SpeechRequestMessage } | { ok: false; requestId: string | null; reason: string } {
  if (!isObj(data) || data.type !== "chatel-speech") return { ok: false, requestId: null, reason: "type" };
  const requestId = data.requestId;
  if (typeof requestId !== "string" || requestId.length < 1 || requestId.length > 64) {
    return { ok: false, requestId: null, reason: "requestId" };
  }
  const bad = (reason: string) => ({ ok: false as const, requestId, reason });
  const action = data.action;
  if (typeof action !== "string" || !(SPEECH_ACTIONS as readonly string[]).includes(action)) return bad("action");
  const p = data.payload;
  if (!isObj(p)) return bad("payload");
  const base = { type: "chatel-speech" as const, requestId };
  switch (action as SpeechAction) {
    case "status":
    case "stop":
      return { ok: true, message: { ...base, action: action as "status" | "stop", payload: {} } };
    case "speak": {
      if (!isValidTtsText(p.text) || !isSpeechLocale(p.locale)) return bad("speak");
      if (p.voice !== undefined && p.voice !== null && !isCuratedVoice(p.locale, p.voice)) return bad("voice");
      if (p.rate !== undefined && p.rate !== null && !isTtsRate(p.rate)) return bad("rate");
      const payload: SpeakPayload = { text: p.text, locale: p.locale };
      if (typeof p.voice === "string") payload.voice = p.voice;
      if (typeof p.rate === "string") payload.rate = p.rate as TtsRate;
      return { ok: true, message: { ...base, action: "speak", payload } };
    }
    case "recognize": {
      if (!isSpeechLocale(p.locale)) return bad("locale");
      return {
        ok: true,
        message: { ...base, action: "recognize", payload: { locale: p.locale, maxSeconds: clampMaxSeconds(p.maxSeconds) } },
      };
    }
    case "assess": {
      if (!isValidReferenceText(p.referenceText) || !isPronunciationLocale(p.locale)) return bad("assess");
      return {
        ok: true,
        message: {
          ...base,
          action: "assess",
          payload: { referenceText: p.referenceText, locale: p.locale, maxSeconds: clampMaxSeconds(p.maxSeconds) },
        },
      };
    }
  }
}

export type SpeechApiRequest =
  | { path: "/api/speech/tts"; json: TtsBody }
  | { path: "/api/speech/recognize" | "/api/speech/pronunciation"; fields: Record<string, string> };

/** The fetch the bridge makes. appId and subject come only from ctx. Audio is added by the caller. */
export function buildSpeechApiRequest(
  message: SpeechRequestMessage,
  ctx: { appId: string | null; subject: SubjectValue },
): SpeechApiRequest | null {
  const target: { appId: string } | { subject: SubjectValue } = ctx.appId ? { appId: ctx.appId } : { subject: ctx.subject };
  switch (message.action) {
    case "speak": {
      const p = message.payload;
      const json: TtsBody = { text: p.text, locale: p.locale, ...target };
      if (p.voice) json.voice = p.voice;
      if (p.rate) json.rate = p.rate;
      return { path: "/api/speech/tts", json };
    }
    case "recognize":
      return { path: "/api/speech/recognize", fields: { locale: message.payload.locale, ...target } };
    case "assess":
      return {
        path: "/api/speech/pronunciation",
        fields: { locale: message.payload.locale, referenceText: message.payload.referenceText, ...target },
      };
    default:
      return null;
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const ERROR_TYPES = new Set(["None", "Omission", "Insertion", "Mispronunciation"]);

/** Copy only the documented fields from API JSON into the iframe result. */
export function projectSpeechResult(action: "recognize", json: unknown): RecognizeResult;
export function projectSpeechResult(action: "assess", json: unknown): AssessResult;
export function projectSpeechResult(action: "recognize" | "assess", json: unknown): RecognizeResult | AssessResult;
export function projectSpeechResult(action: "recognize" | "assess", json: unknown): RecognizeResult | AssessResult {
  const j = isObj(json) ? json : {};
  if (action === "recognize") {
    const r: RecognizeResult = { text: str(j.text), durationSeconds: num(j.durationSeconds) };
    if (j.noMatch === true) r.noMatch = true;
    return r;
  }
  const words = Array.isArray(j.words) ? j.words : [];
  const r: AssessResult = {
    recognizedText: str(j.recognizedText),
    accuracyScore: num(j.accuracyScore),
    fluencyScore: num(j.fluencyScore),
    completenessScore: num(j.completenessScore),
    pronunciationScore: num(j.pronunciationScore),
    words: words.map((w) => {
      const wo = isObj(w) ? w : {};
      const errorType = typeof wo.errorType === "string" && ERROR_TYPES.has(wo.errorType) ? wo.errorType : "None";
      return { word: str(wo.word), accuracyScore: num(wo.accuracyScore), errorType: errorType as AssessWord["errorType"] };
    }),
    durationSeconds: num(j.durationSeconds),
  };
  if (j.noMatch === true) r.noMatch = true;
  return r;
}

/** Map an HTTP response (status, JSON code, redirect) to a Speech_Error_Code. */
export function mapApiError(res: { status: number; type?: string; code?: unknown }): SpeechErrorCode {
  if (res.type === "opaqueredirect" || res.status === 401) return "unauthorized";
  // The per-app speech switch: apps already hide speech on speech_unavailable.
  if (res.status === 403 && res.code === "speech_unavailable") return "speech_unavailable";
  if (res.status === 403 || res.status === 404) return "forbidden";
  if (res.status === 400) return "validation";
  if (res.status === 413) return "too_large";
  if (res.status === 429) return res.code === "quota_exceeded" ? "quota_exceeded" : "rate_limited";
  if (res.status === 503) return "speech_unavailable";
  return "speech_failed";
}
