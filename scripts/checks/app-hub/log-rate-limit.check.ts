// Feature: teacher-app-hub-logs-share, Property 22: Log rate limit window
import assert from "node:assert/strict";
import fc from "fast-check";
import { CUSTOM_LOG_LIMITS } from "@/lib/app-logs/custom-log-validate";
import { createMemoryRateLimiter, decideSlidingWindow } from "@/lib/speech/rate-limit-core";
import { propAsync } from "../speech/harness";

const LIMIT = CUSTOM_LOG_LIMITS.ratePerWindow;
const WINDOW = CUSTOM_LOG_LIMITS.rateWindowMs;

propAsync(
  "at most 60 allowed per 60 s; denials only when full; retry-after is honest",
  fc.array(fc.integer({ min: 0, max: 3000 }), { minLength: 1, maxLength: 200 }),
  async (gaps) => {
    const limiter = createMemoryRateLimiter(LIMIT, WINDOW);
    let t = 1_000_000;
    const allowed: number[] = [];
    for (const gap of gaps) {
      t += gap;
      const d = await limiter("u", t);
      const recent = allowed.filter((a) => a > t - WINDOW).length;
      if (d.allowed) {
        assert.ok(recent < LIMIT, "allowed while full");
        allowed.push(t);
      } else {
        assert.equal(recent, LIMIT, "denied while room");
        const later = decideSlidingWindow(allowed, t + d.retryAfterSeconds * 1000, LIMIT, WINDOW);
        assert.ok(later.allowed, "retry-after too short");
      }
      assert.ok(allowed.filter((a) => a > t - WINDOW).length <= LIMIT);
    }
  },
);

propAsync("the 61st request in one burst is denied", fc.constant(null), async () => {
  const limiter = createMemoryRateLimiter(LIMIT, WINDOW);
  for (let i = 0; i < LIMIT; i++) assert.ok((await limiter("u", 5000 + i)).allowed);
  const d = await limiter("u", 5000 + LIMIT);
  assert.equal(d.allowed, false);
});
