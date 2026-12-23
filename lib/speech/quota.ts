// Monthly per-account speech cap: a check point only in this slice.
//
// Estimated units are known before the Azure call (TTS characters from the
// validated text, audio seconds from the parsed WAV). A later slice compares
// monthlySpeechTotals + estimateSpeechCost against a configured USD cap; that
// needs SPEECH_PRICING filled in first.

import type { UserRole } from "@/models/User";

export interface QuotaInput {
  userId: string;
  role: UserRole;
  schoolId: string | null;
  operation: "tts" | "recognize" | "pronunciation";
  estimatedUnits: { characters: number } | { audioSeconds: number };
}

export type QuotaDecision = { allowed: true } | { allowed: false; reason: "monthly_cap" };

/** Future monthly per-account cap. First slice: null = no cap. */
export interface SpeechQuotaConfig {
  monthly: null | {
    /** USD per account per calendar month in Asia/Hong_Kong, using estimateSpeechCost. */
    usdPerAccount?: number;
    /** Overrides by role, e.g. { student: 5 }. Admins are never capped. */
    usdByRole?: Partial<Record<Exclude<UserRole, "admin">, number>>;
  };
}

export const SPEECH_QUOTA: SpeechQuotaConfig = { monthly: null };

export async function checkSpeechQuota(_input: QuotaInput): Promise<QuotaDecision> {
  return { allowed: true };
}
