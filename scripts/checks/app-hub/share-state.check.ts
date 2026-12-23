// Feature: teacher-app-hub-logs-share, Property 4: Share state precedence
import assert from "node:assert/strict";
import fc from "fast-check";
import { effectiveShareState, type EffectiveAudience, type ShareControls, type ShareState } from "@/lib/share-control";
import { check, prop } from "../speech/harness";
import { arbClassIds, arbControlsAndNow, T0 } from "./arbitraries";

/** An independent reference: a decision table instead of early returns. */
function reference(a: EffectiveAudience, c: ShareControls, now: Date): ShareState {
  const t = now.getTime();
  const hasAudience = a.classIds.length > 0 || a.colleagues;
  const beforeStart = c.shareStartsAt !== null && t < c.shareStartsAt.getTime();
  const atOrAfterEnd = c.shareEndsAt !== null && t >= c.shareEndsAt.getTime();
  const states: [boolean, ShareState][] = [
    [!hasAudience, "private"],
    [c.sharePaused, "paused"],
    [beforeStart, "scheduled"],
    [atOrAfterEnd, "expired"],
    [true, "active"],
  ];
  return states.find(([cond]) => cond)![1];
}

prop(
  "effectiveShareState equals the reference precedence at window edges",
  fc.tuple(fc.record({ classIds: arbClassIds, colleagues: fc.boolean() }), arbControlsAndNow),
  ([audience, { c, now }]) => {
    assert.equal(effectiveShareState(audience, c, now), reference(audience, c, now));
  },
  { numRuns: 300 },
);

check("named examples: every state, start inclusive, end exclusive", () => {
  const a = { classIds: ["x"], colleagues: false };
  const base: ShareControls = {
    sharePaused: false,
    shareStartsAt: null,
    shareEndsAt: null,
    speechEnabled: true,
    customLoggingEnabled: true,
  };
  const now = new Date(T0);
  assert.equal(effectiveShareState({ classIds: [], colleagues: false }, { ...base, sharePaused: true }, now), "private");
  assert.equal(effectiveShareState(a, { ...base, sharePaused: true }, now), "paused");
  assert.equal(effectiveShareState(a, { ...base, shareStartsAt: new Date(T0 + 1) }, now), "scheduled");
  assert.equal(effectiveShareState(a, { ...base, shareStartsAt: new Date(T0) }, now), "active", "start inclusive");
  assert.equal(effectiveShareState(a, { ...base, shareEndsAt: new Date(T0) }, now), "expired", "end exclusive");
  assert.equal(effectiveShareState(a, { ...base, shareEndsAt: new Date(T0 + 1) }, now), "active");
  assert.equal(effectiveShareState({ classIds: [], colleagues: true }, base, now), "active");
});
