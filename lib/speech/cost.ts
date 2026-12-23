// Estimated Azure Speech cost. Client-safe.

/**
 * USD rates for Azure Speech, pay-as-you-go. null = not set: the report shows
 * "未設定單價" instead of a number. An operator fills these from
 * https://azure.microsoft.com/pricing/details/cognitive-services/speech-services/
 * for the eastasia resource and its tier, and records the date checked. Also
 * confirm how Azure counts TTS characters (for example CJK characters or SSML
 * markup) before relying on the figure.
 */
export interface SpeechPricing {
  ttsUsdPerMillionChars: number | null;
  recognitionUsdPerAudioHour: number | null;
  pronunciationUsdPerAudioHour: number | null;
  lastChecked: string | null;
}

export const SPEECH_PRICING: SpeechPricing = {
  ttsUsdPerMillionChars: null,
  recognitionUsdPerAudioHour: null,
  pronunciationUsdPerAudioHour: null,
  lastChecked: null,
};

export interface SpeechCostTotals {
  ttsCharacters: number;
  recognitionSeconds: number;
  pronunciationSeconds: number;
}

export function speechRatesConfigured(pricing: SpeechPricing = SPEECH_PRICING): boolean {
  return (
    pricing.ttsUsdPerMillionChars !== null &&
    pricing.recognitionUsdPerAudioHour !== null &&
    pricing.pronunciationUsdPerAudioHour !== null
  );
}

/** null when a rate needed for a non-zero total is not set. */
export function estimateSpeechCost(t: SpeechCostTotals, pricing: SpeechPricing = SPEECH_PRICING): number | null {
  const parts: [number, number | null, number][] = [
    [t.ttsCharacters, pricing.ttsUsdPerMillionChars, 1_000_000],
    [t.recognitionSeconds, pricing.recognitionUsdPerAudioHour, 3600],
    [t.pronunciationSeconds, pricing.pronunciationUsdPerAudioHour, 3600],
  ];
  let total = 0;
  for (const [amount, rate, per] of parts) {
    if (amount <= 0) continue;
    if (rate === null) return null;
    total += (amount / per) * rate;
  }
  return total;
}
