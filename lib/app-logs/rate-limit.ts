import "server-only";
import { connectDB } from "@/lib/mongodb";
import { isDuplicateKeyError } from "@/lib/duplicate-key";
import { CUSTOM_LOG_LIMITS } from "@/lib/app-logs/custom-log-validate";
import { decideSlidingWindow, type RateLimitFn } from "@/lib/speech/rate-limit-core";
import { AppLogRateWindow } from "@/models/AppLogRateWindow";

/**
 * 60 custom log requests per account per 60 s, held across the app replicas
 * in its own collection (apart from the speech limit). Same algorithm as
 * lib/speech/rate-limit.ts: one atomic update that matches only when there is
 * room; a duplicate-key error on the upsert means the request is limited.
 */
export const mongoLogRateLimiter: RateLimitFn = async (userId, now) => {
  const limit = CUSTOM_LOG_LIMITS.ratePerWindow;
  const windowMs = CUSTOM_LOG_LIMITS.rateWindowMs;
  const cutoff = now - windowMs;
  await connectDB();
  try {
    await AppLogRateWindow.findOneAndUpdate(
      { _id: userId, $or: [{ [`hits.${limit - 1}`]: { $exists: false } }, { "hits.0": { $lte: cutoff } }] },
      { $push: { hits: { $each: [now], $slice: -limit } }, $set: { expiresAt: new Date(now + windowMs) } },
      { upsert: true },
    );
    return { allowed: true };
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const doc = await AppLogRateWindow.findById(userId).lean<{ hits?: number[] } | null>();
    const decision = decideSlidingWindow(doc?.hits ?? [], now, limit, windowMs);
    return decision.allowed ? { allowed: false, retryAfterSeconds: 1 } : decision;
  }
};
