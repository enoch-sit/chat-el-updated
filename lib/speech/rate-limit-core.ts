// Sliding-window rate limit decision, shared by the MongoDB store
// (lib/speech/rate-limit.ts) and the in-memory store used by checks.

import { SPEECH_LIMITS } from "@/lib/speech/catalog";

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };
export type RateLimitFn = (userId: string, now: number) => Promise<RateLimitDecision>;

/** hits = allowed request times (ms) for one account, ascending, at most `limit` kept. */
export function decideSlidingWindow(
  hits: readonly number[],
  now: number,
  limit: number = SPEECH_LIMITS.rateLimitPerWindow,
  windowMs: number = SPEECH_LIMITS.rateWindowMs,
): { allowed: true; nextHits: number[] } | { allowed: false; retryAfterSeconds: number } {
  const recent = hits.filter((t) => t > now - windowMs);
  if (recent.length < limit) return { allowed: true, nextHits: [...recent, now].slice(-limit) };
  const oldest = recent[recent.length - limit]!;
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) };
}

export function createMemoryRateLimiter(
  limit: number = SPEECH_LIMITS.rateLimitPerWindow,
  windowMs: number = SPEECH_LIMITS.rateWindowMs,
): RateLimitFn {
  const store = new Map<string, number[]>();
  return async (userId, now) => {
    const d = decideSlidingWindow(store.get(userId) ?? [], now, limit, windowMs);
    if (!d.allowed) return d;
    store.set(userId, d.nextHits);
    return { allowed: true };
  };
}
