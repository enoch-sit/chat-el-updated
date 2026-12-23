// SSML for Azure TTS. Built and escaped on the server; apps never send SSML.

import { TTS_RATES, type SpeechLocale, type TtsRate } from "@/lib/speech/catalog";

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]!);
}

/** `locale`, `voice` and `rate` are allowlisted by validate.ts before this runs. */
export function buildSsml(input: { text: string; locale: SpeechLocale; voice: string; rate: TtsRate }): string {
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${input.locale}">` +
    `<voice name="${escapeXml(input.voice)}"><prosody rate="${TTS_RATES[input.rate]}">${escapeXml(input.text)}</prosody></voice></speak>`
  );
}
