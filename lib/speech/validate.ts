// Field rules for speech requests. Pure; the server validators and the
// parent-page bridge (lib/speech/protocol.ts) share these predicates, so both
// sides agree on what is valid.

import {
  CURATED_VOICES,
  PRONUNCIATION_LOCALES,
  SPEECH_LIMITS,
  SPEECH_LOCALES,
  TTS_RATES,
  type SpeechLocale,
  type TtsRate,
} from "./catalog";

/** Code points XML 1.0 cannot carry, plus lone surrogates. Tab, LF, CR and emoji are fine. */
export const XML_INVALID_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export function isSpeechLocale(v: unknown): v is SpeechLocale {
  return typeof v === "string" && (SPEECH_LOCALES as readonly string[]).includes(v);
}

export function isPronunciationLocale(v: unknown): v is SpeechLocale {
  return typeof v === "string" && (PRONUNCIATION_LOCALES as readonly string[]).includes(v);
}

export function isCuratedVoice(locale: SpeechLocale, v: unknown): v is string {
  return typeof v === "string" && CURATED_VOICES[locale].some((voice) => voice.name === v);
}

export function isTtsRate(v: unknown): v is TtsRate {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(TTS_RATES, v);
}

/** Trimmed 1..1000 and no XML-invalid characters. */
export function isValidTtsText(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const t = v.trim();
  return t.length >= 1 && t.length <= SPEECH_LIMITS.ttsMaxChars && !XML_INVALID_CHARS.test(t);
}

/** Trimmed 1..500. */
export function isValidReferenceText(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const t = v.trim();
  return t.length >= 1 && t.length <= SPEECH_LIMITS.referenceTextMaxChars;
}

export interface TtsInput {
  text: string;
  locale: SpeechLocale;
  voice: string;
  rate: TtsRate;
  appId: string | null;
  subject: unknown;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function parseTtsBody(raw: unknown): { ok: true; value: TtsInput } | { ok: false } {
  if (!isPlainObject(raw)) return { ok: false };
  if (Object.prototype.hasOwnProperty.call(raw, "ssml")) return { ok: false };
  const { text, locale, voice, rate, appId, subject } = raw;
  if (!isValidTtsText(text) || !isSpeechLocale(locale)) return { ok: false };
  if (voice !== undefined && !isCuratedVoice(locale, voice)) return { ok: false };
  if (rate !== undefined && !isTtsRate(rate)) return { ok: false };
  if (appId !== undefined && appId !== null && typeof appId !== "string") return { ok: false };
  return {
    ok: true,
    value: {
      text: text.trim(),
      locale,
      voice: voice ?? CURATED_VOICES[locale][0]!.name,
      rate: rate ?? "normal",
      appId: typeof appId === "string" && appId !== "" ? appId : null,
      subject,
    },
  };
}

function formText(form: FormData, name: string): string | undefined | null {
  const v = form.get(name);
  if (v === null) return undefined;
  return typeof v === "string" ? v : null; // null = a file where text was expected
}

function formAudio(form: FormData): File | null {
  const v = form.get("audio");
  return v !== null && typeof v !== "string" ? (v as File) : null;
}

export interface RecognizeInput {
  locale: SpeechLocale;
  appId: string | null;
  subject: unknown;
  audio: File;
}

export function parseRecognizeFields(form: FormData): { ok: true; value: RecognizeInput } | { ok: false; status: 400 } {
  const locale = formText(form, "locale");
  const appId = formText(form, "appId");
  const subject = formText(form, "subject");
  const audio = formAudio(form);
  if (!isSpeechLocale(locale) || appId === null || subject === null || !audio) return { ok: false, status: 400 };
  return { ok: true, value: { locale, appId: appId ? appId : null, subject, audio } };
}

export interface PronunciationInput extends RecognizeInput {
  referenceText: string;
}

export function parsePronunciationFields(
  form: FormData,
): { ok: true; value: PronunciationInput } | { ok: false; status: 400 } {
  const locale = formText(form, "locale");
  const referenceText = formText(form, "referenceText");
  const appId = formText(form, "appId");
  const subject = formText(form, "subject");
  const audio = formAudio(form);
  if (!isPronunciationLocale(locale) || !isValidReferenceText(referenceText)) return { ok: false, status: 400 };
  if (appId === null || subject === null || !audio) return { ok: false, status: 400 };
  return {
    ok: true,
    value: { locale, referenceText: referenceText.trim(), appId: appId ? appId : null, subject, audio },
  };
}
