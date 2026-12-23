// Feature: teacher-app-hub-logs-share, Property 10: Policy transitions
import assert from "node:assert/strict";
import fc from "fast-check";
import { parseSharePatch } from "@/lib/share-control";
import { check, prop } from "../speech/harness";
import { arbPolicy, arbStored, CLASS_POOL } from "./arbitraries";
import { NOW } from "./share-patch-gen";

/** Otherwise-valid bodies: booleans only, classes always shareable when pupils are on. */
const arbValidBody = fc.record(
  {
    sharedWithStudents: fc.boolean(),
    sharedWithColleagues: fc.boolean(),
    customLoggingEnabled: fc.boolean(),
    paused: fc.boolean(),
    speechEnabled: fc.boolean(),
  },
  { requiredKeys: [] },
);

prop(
  "403 policy_restricted iff the body turns on a disallowed option",
  fc.tuple(arbStored, arbPolicy, arbValidBody),
  ([stored, policy, raw]) => {
    const body: Record<string, unknown> = { ...raw };
    if (body.sharedWithStudents === true) body.classIds = [CLASS_POOL[0]];
    if (Object.keys(raw).length === 0) body.paused = false;
    // Valid window so rules 3 and 4 pass.
    const s = { ...stored, shareStartsAt: null, shareEndsAt: null };
    const r = parseSharePatch({ body, stored: s, policy, shareableClassIds: CLASS_POOL, now: NOW });
    const transition =
      (body.sharedWithStudents === true && !s.sharedWithStudents && policy.studentShareScope === "disabled") ||
      (body.sharedWithColleagues === true && !s.sharedWithColleagues && !policy.allowColleagueShare) ||
      (body.customLoggingEnabled === true && !s.customLoggingEnabled && !policy.allowCustomLogging);
    if (transition) {
      assert.equal(r.ok, false);
      assert.equal((r as { status: number }).status, 403);
      assert.equal((r as { code: string }).code, "policy_restricted");
    } else {
      assert.equal(r.ok, true, JSON.stringify({ body, policy }));
    }
  },
  { numRuns: 300 },
);

check("re-sending a stored value the policy now disallows is accepted", () => {
  const stored = {
    sharedWithStudents: true,
    sharedClassIds: [CLASS_POOL[0]!],
    sharedWithColleagues: true,
    sharePaused: false,
    shareStartsAt: null,
    shareEndsAt: null,
    speechEnabled: true,
    customLoggingEnabled: true,
  };
  const policy = { studentShareScope: "disabled" as const, allowColleagueShare: false, allowCustomLogging: false };
  const r = parseSharePatch({
    body: { sharedWithStudents: true, classIds: [CLASS_POOL[0]], sharedWithColleagues: true, customLoggingEnabled: true, paused: true },
    stored,
    policy,
    shareableClassIds: CLASS_POOL,
    now: NOW,
  });
  assert.ok(r.ok);
  assert.deepEqual(r.update, { sharePaused: true });
});
