import "server-only";
import { parseSpeechEnv, type SpeechConfig } from "@/lib/speech/env";

// The only place the Azure Speech key is read. Server env names:
// AZURE_SPEECH_KEY, AZURE_SPEECH_REGION, AZURE_SPEECH_ENDPOINT (never NEXT_PUBLIC_).

const warned = new Set<string>();
function warnOnce(message: string) {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(message);
}

/** Read per call, so a container restart with new env applies without code changes. */
export function getSpeechConfig(): SpeechConfig {
  return parseSpeechEnv(process.env, warnOnce);
}
