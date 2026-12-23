// Feature: azure-speech-teacher-apps, Property 9: Sliding-window rate limit
import assert from "node:assert/strict";
import fc from "fast-check";
import { createMemoryRateLimiter, decideSlidingWindow } from "@/lib/speech/rate-limit-core";
import { propAsync } from "./harness";

const LIMIT = 30;
const WINDOW = 60_000;

// Bursts and gaps: non-decreasing times.
const timesArb = fc
  .array(fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 500 }), fc.integer({ min: 0, max: 70_000 })), {
    minLength: 1,
    maxLength: 150,
  })
  .map((gaps) => {
    let t = 1_700_000_000_000;
    return gaps.map((g) => (t += g));
  });

propAsync("P9 at most 30 per 60 s, denials only when full, retryAfter is enough", timesArb, async (times) => {
  const limiter = createMemoryRateLimiter(LIMIT, WINDOW);
  let hits: number[] = [];
  const allowed: number[] = [];
  for (const now of times) {
    const pure = decideSlidingWindow(hits, now, LIMIT, WINDOW);
    const mem = await limiter("u1", now);
    assert.equal(mem.allowed, pure.allowed);
    const inWindow = allowed.filter((t) => t > now - WINDOW).length;
    if (pure.allowed) {
      assert.ok(inWindow < LIMIT);
      hits = pure.nextHits;
      allowed.push(now);
    } else {
      assert.equal(inWindow, LIMIT);
      // A request retryAfterSeconds later would be allowed.
      const later = now + pure.retryAfterSeconds * 1000;
      assert.ok(decideSlidingWindow(hits, later, LIMIT, WINDOW).allowed);
      assert.ok(pure.retryAfterSeconds >= 1);
    }
  }
  // Brute force every window that starts at an allowed request.
  for (const start of allowed) {
    assert.ok(allowed.filter((t) => t >= start && t < start + WINDOW).length <= LIMIT);
  }
});
