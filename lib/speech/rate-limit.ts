import "server-only";
import { connectDB } from "@/lib/mongodb";
import { isDuplicateKeyError } from "@/lib/duplicate-key";
import { SPEECH_LIMITS } from "@/lib/speech/catalog";
import { decideSlidingWindow, type RateLimitFn } from "@/lib/speech/rate-limit-core";
import { SpeechRateWindow } from "@/models/SpeechRateWindow";

/**
 * 30 speech requests per account per 60 s, held across the app replicas by
 * one atomic update per request. The filter matches only when there is room
 * (fewer than 30 stored hits, or the oldest of 30 is outside the window), the
 * same rule as decideSlidingWindow. When it does not match an existing window
 * the upsert collides on _id, which means the request is limited. Denied
 * requests are not stored.
 */
export const mongoRateLimiter: RateLimitFn = async (userId, now) => {
  const limit = SPEECH_LIMITS.rateLimitPerWindow;
  const windowMs = SPEECH_LIMITS.rateWindowMs;
  const cutoff = now - windowMs;
  await connectDB();
  try {
    await SpeechRateWindow.findOneAndUpdate(
      { _id: userId, $or: [{ [`hits.${limit - 1}`]: { $exists: false } }, { "hits.0": { $lte: cutoff } }] },
      { $push: { hits: { $each: [now], $slice: -limit } }, $set: { expiresAt: new Date(now + windowMs) } },
      { upsert: true },
    );
    return { allowed: true };
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const doc = await SpeechRateWindow.findById(userId).lean<{ hits?: number[] } | null>();
    const decision = decideSlidingWindow(doc?.hits ?? [], now, limit, windowMs);
    return decision.allowed ? { allowed: false, retryAfterSeconds: 1 } : decision;
  }
};
