// Feature: teacher-app-hub-logs-share, Property 2: School policy patch parsing
import assert from "node:assert/strict";
import fc from "fast-check";
import { parseSharePolicyPatch, STUDENT_SHARE_SCOPES } from "@/lib/share-control";
import { check, prop } from "../speech/harness";

const arbInput: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom(undefined, null, 1, "x", true, [] as unknown[]),
  fc.record(
    {
      studentShareScope: fc.oneof(fc.constantFrom(...STUDENT_SHARE_SCOPES), fc.constantFrom("all", 1, null, "")),
      allowColleagueShare: fc.oneof(fc.boolean(), fc.constantFrom("true", 0, null)),
      allowCustomLogging: fc.oneof(fc.boolean(), fc.constantFrom("false", 1, null)),
      other: fc.anything(),
    },
    { requiredKeys: [] },
  ),
);

prop("parseSharePolicyPatch succeeds iff present fields are valid; set = present recognized fields", arbInput, (raw) => {
  const r = parseSharePolicyPatch(raw);
  const isObj = raw !== null && typeof raw === "object" && !Array.isArray(raw);
  if (!isObj) {
    assert.equal(r.ok, false);
    return;
  }
  const o = raw as Record<string, unknown>;
  const valid =
    (o.studentShareScope === undefined ||
      (typeof o.studentShareScope === "string" && (STUDENT_SHARE_SCOPES as readonly string[]).includes(o.studentShareScope))) &&
    (o.allowColleagueShare === undefined || typeof o.allowColleagueShare === "boolean") &&
    (o.allowCustomLogging === undefined || typeof o.allowCustomLogging === "boolean");
  assert.equal(r.ok, valid);
  if (r.ok) {
    const expected: Record<string, unknown> = {};
    for (const k of ["studentShareScope", "allowColleagueShare", "allowCustomLogging"]) {
      if (o[k] !== undefined) expected[k] = o[k];
    }
    assert.deepEqual(r.set, expected);
  }
});

check("parseSharePolicyPatch examples", () => {
  assert.deepEqual(parseSharePolicyPatch({}), { ok: true, set: {} });
  assert.deepEqual(parseSharePolicyPatch({ allowCustomLogging: false, extra: 1 }), {
    ok: true,
    set: { allowCustomLogging: false },
  });
  assert.equal(parseSharePolicyPatch({ studentShareScope: "everyone" }).ok, false);
  assert.equal(parseSharePolicyPatch("x").ok, false);
});
