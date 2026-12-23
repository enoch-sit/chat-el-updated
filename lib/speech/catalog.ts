// Azure Speech catalog for 老師自訂工具 apps: locales, curated voices, limits.
//
// Client-safe and pure: the server routes, the parent-page bridge, the
// generation prompt and the status route all read these, so they cannot drift.

export const SPEECH_LOCALES = ["en-US", "zh-HK", "zh-CN"] as const;
export type SpeechLocale = (typeof SPEECH_LOCALES)[number];

export interface CuratedVoice {
  name: string;
  gender: "female" | "male";
  label: { "zh-Hant": string; en: string };
}

/**
 * First entry is the default for the locale.
 * Confirm every name against GET https://{region}.tts.speech.microsoft.com/cognitiveservices/voices/list
 * (names only; never log the key). Remove any name the list does not contain,
 * keeping at least two per locale. All nine names were in the eastasia list on
 * 2026-12-22.
 */
export const CURATED_VOICES: Record<SpeechLocale, readonly CuratedVoice[]> = {
  "en-US": [
    { name: "en-US-JennyNeural", gender: "female", label: { "zh-Hant": "Jenny（女）", en: "Jenny (female)" } },
    { name: "en-US-GuyNeural", gender: "male", label: { "zh-Hant": "Guy（男）", en: "Guy (male)" } },
    { name: "en-US-AriaNeural", gender: "female", label: { "zh-Hant": "Aria（女）", en: "Aria (female)" } },
  ],
  "zh-HK": [
    { name: "zh-HK-HiuMaanNeural", gender: "female", label: { "zh-Hant": "曉曼（女）", en: "HiuMaan (female)" } },
    { name: "zh-HK-WanLungNeural", gender: "male", label: { "zh-Hant": "雲龍（男）", en: "WanLung (male)" } },
    { name: "zh-HK-HiuGaaiNeural", gender: "female", label: { "zh-Hant": "曉佳（女）", en: "HiuGaai (female)" } },
  ],
  "zh-CN": [
    { name: "zh-CN-XiaoxiaoNeural", gender: "female", label: { "zh-Hant": "曉曉（女）", en: "Xiaoxiao (female)" } },
    { name: "zh-CN-YunxiNeural", gender: "male", label: { "zh-Hant": "雲希（男）", en: "Yunxi (male)" } },
    { name: "zh-CN-XiaoyiNeural", gender: "female", label: { "zh-Hant": "曉伊（女）", en: "Xiaoyi (female)" } },
  ],
};

/** Locales that pronunciation assessment accepts in this slice. */
export const PRONUNCIATION_LOCALES: readonly SpeechLocale[] = ["en-US"];

export const TTS_RATES = { slow: "-25%", normal: "0%", fast: "+25%" } as const;
export type TtsRate = keyof typeof TTS_RATES;

export const SPEECH_LIMITS = {
  /** UTF-16 code units (JS string length), after trim. */
  ttsMaxChars: 1000,
  /** After trim. */
  referenceTextMaxChars: 500,
  /** WAV file bytes. */
  audioMaxBytes: 1_048_576,
  audioMaxSeconds: 30,
  audioMinSeconds: 0.3,
  recordDefaultSeconds: 15,
  recordMinSeconds: 1,
  recordMaxSeconds: 30,
  azureTimeoutMs: 15_000,
  rateLimitPerWindow: 30,
  rateWindowMs: 60_000,
} as const;

/** Body caps checked on Content-Length before a body is read. */
export const SPEECH_BODY_CAPS = {
  tts: 16 * 1024,
  audio: SPEECH_LIMITS.audioMaxBytes + 16 * 1024,
} as const;
