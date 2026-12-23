// Build one SpeechUsage document. Pure. The record holds units only: never
// the TTS text, reference text, transcript or audio.

import { CUSTOM_TOOLS_TOPIC } from "@/lib/custom-tools";
import type { SpeechLocale } from "@/lib/speech/catalog";
import { audioTenths } from "@/lib/speech/wav";
import type { SubjectValue } from "@/lib/subjects";
import type { UsageIdentity } from "@/lib/usage-identity";

export type SpeechOperation = "tts" | "recognize" | "pronunciation";
export type SpeechEndpoint = "/api/speech/tts" | "/api/speech/recognize" | "/api/speech/pronunciation";

export interface SpeechUsageInput {
  subject: SubjectValue;
  appId: string | null;
  operation: SpeechOperation;
  locale: SpeechLocale;
  /** TTS only. */
  voice?: string;
  /** TTS only: used for its length, never stored. */
  text?: string;
  /** Recognize / pronunciation. */
  audioDataBytes?: number;
  endpoint: SpeechEndpoint;
}

export interface SpeechUsageDoc {
  userId: string;
  username: string;
  displayName: string | null;
  role: string | null;
  schoolId: string | null;
  schoolName: string | null;
  subject: SubjectValue;
  topic: string;
  appId: string | null;
  operation: SpeechOperation;
  locale: SpeechLocale;
  voice: string | null;
  characters: number;
  audioSeconds: number;
  endpoint: SpeechEndpoint;
}

export function buildSpeechUsageRecord(
  session: { userId: string; username: string },
  identity: UsageIdentity,
  input: SpeechUsageInput,
): SpeechUsageDoc {
  const tts = input.operation === "tts";
  return {
    userId: session.userId,
    username: session.username,
    displayName: identity.displayName,
    role: identity.role,
    schoolId: identity.schoolId,
    schoolName: identity.schoolName,
    subject: input.subject,
    topic: CUSTOM_TOOLS_TOPIC,
    appId: input.appId ?? null,
    operation: input.operation,
    locale: input.locale,
    voice: tts ? (input.voice ?? null) : null,
    characters: tts ? (input.text ?? "").length : 0,
    audioSeconds: tts ? 0 : audioTenths(input.audioDataBytes ?? 0) / 10,
    endpoint: input.endpoint,
  };
}
