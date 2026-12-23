import "server-only";
import { connectDB } from "@/lib/mongodb";
import type { SessionPayload } from "@/lib/session";
import { resolveUsageIdentity } from "@/lib/token-usage";
import { buildSpeechUsageRecord, type SpeechOperation, type SpeechUsageInput } from "@/lib/speech/usage-record";
import { SpeechUsage } from "@/models/SpeechUsage";

/**
 * Persist one SpeechUsage record. Runs inside after(), so it never blocks the
 * response, and swallows its own errors: usage accounting must never break a
 * request. The log names the operation and endpoint only.
 */
export async function recordSpeechUsage(session: SessionPayload, input: SpeechUsageInput): Promise<void> {
  try {
    await connectDB();
    const identity = await resolveUsageIdentity(session);
    await SpeechUsage.create(buildSpeechUsageRecord(session, identity, input));
  } catch {
    console.error("[speech-usage] Failed to record", { operation: input.operation, endpoint: input.endpoint });
  }
}

/** Fixed offset of Asia/Hong_Kong (no DST), matching REPORT_TIMEZONE. */
const HK_OFFSET_MS = 8 * 60 * 60 * 1000;

/** [start, end) of the Hong Kong calendar month containing `at`. */
export function hongKongMonthRange(at: Date): { start: Date; end: Date } {
  const local = new Date(at.getTime() + HK_OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  return {
    start: new Date(Date.UTC(y, m, 1) - HK_OFFSET_MS),
    end: new Date(Date.UTC(y, m + 1, 1) - HK_OFFSET_MS),
  };
}

export type MonthlySpeechTotals = Record<SpeechOperation, { requests: number; characters: number; audioSeconds: number }>;

/**
 * One account's speech use this Hong Kong month, by operation. Served by the
 * { userId: 1, createdAt: -1 } index. Not called by any route yet: it is the
 * input for a later monthly cap in checkSpeechQuota.
 */
export async function monthlySpeechTotals(userId: string, at: Date): Promise<MonthlySpeechTotals> {
  await connectDB();
  const { start, end } = hongKongMonthRange(at);
  const rows = await SpeechUsage.aggregate<{ _id: SpeechOperation; requests: number; characters: number; audioSeconds: number }>([
    { $match: { userId, createdAt: { $gte: start, $lt: end } } },
    {
      $group: {
        _id: "$operation",
        requests: { $sum: 1 },
        characters: { $sum: { $ifNull: ["$characters", 0] } },
        audioSeconds: { $sum: { $ifNull: ["$audioSeconds", 0] } },
      },
    },
  ]);
  const totals: MonthlySpeechTotals = {
    tts: { requests: 0, characters: 0, audioSeconds: 0 },
    recognize: { requests: 0, characters: 0, audioSeconds: 0 },
    pronunciation: { requests: 0, characters: 0, audioSeconds: 0 },
  };
  for (const r of rows) {
    if (r._id in totals) totals[r._id] = { requests: r.requests, characters: r.characters, audioSeconds: r.audioSeconds };
  }
  return totals;
}
