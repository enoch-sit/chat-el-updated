// Parse the Azure Speech server environment into a SpeechConfig.
//
// Pure: it takes an env object and reads nothing itself, so checks can drive it
// with a fake key. lib/speech/config.ts is the only caller that passes the
// real server environment. Warnings name the variable only, never a value.

export interface SpeechConfig {
  available: boolean;
  /** Never serialized (see toJSON); only the Azure client reads it. */
  key: string | null;
  region: string | null;
  ttsEndpoint: string | null;
  sttEndpoint: string | null;
}

const REGION = /^[a-z0-9]+$/;

function withSafeJson(config: SpeechConfig): SpeechConfig {
  // Non-enumerable, so JSON.stringify / console.log of the object can never
  // print the key.
  Object.defineProperty(config, "toJSON", {
    value: () => ({ available: config.available, region: config.region }),
    enumerable: false,
  });
  Object.defineProperty(config, "key", { value: config.key, enumerable: false, writable: false });
  return config;
}

export function parseSpeechEnv(
  env: Record<string, string | undefined>,
  warn: (message: string) => void = (m) => console.warn(m),
): SpeechConfig {
  const key = env.AZURE_SPEECH_KEY?.trim() ?? "";
  const region = env.AZURE_SPEECH_REGION?.trim() ?? "";
  if (!key || !region || !REGION.test(region)) {
    return withSafeJson({ available: false, key: null, region: null, ttsEndpoint: null, sttEndpoint: null });
  }
  const derivedTts = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const configured = env.AZURE_SPEECH_ENDPOINT?.trim() ?? "";
  let ttsEndpoint = derivedTts;
  if (configured) {
    if (configured.startsWith("https://") && isTtsEndpoint(configured)) ttsEndpoint = configured;
    else warn("[speech] AZURE_SPEECH_ENDPOINT is not an https TTS endpoint; using the regional default");
  }
  return withSafeJson({
    available: true,
    key,
    region,
    ttsEndpoint,
    sttEndpoint: `https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1`,
  });
}

/**
 * A configured endpoint is used for TTS only when it is a TTS path. Azure
 * resources often show a generic `https://<region>.api.cognitive.microsoft.com/`
 * endpoint, which does not synthesize; the regional TTS endpoint is used then.
 */
function isTtsEndpoint(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /\/cognitiveservices\/v1\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}
