// Feature: teacher-app-hub-logs-share, Property 3: Effective audience and policy restriction
import assert from "node:assert/strict";
import fc from "fast-check";
import { effectiveAudience, isPolicyRestricted } from "@/lib/share-control";
import { check, prop } from "../speech/harness";
import { arbClassIds, arbCreatorShare, arbPolicy, CLASS_POOL } from "./arbitraries";

prop(
  "effectiveAudience follows the scope table; isPolicyRestricted names dropped audience",
  fc.tuple(arbCreatorShare, arbPolicy, arbClassIds),
  ([share, policy, owner]) => {
    const a = effectiveAudience(share, policy, owner);
    let expected: string[] = [];
    if (share.sharedWithStudents && policy.studentShareScope === "school_classes") expected = [...new Set(share.sharedClassIds)];
    if (share.sharedWithStudents && policy.studentShareScope === "own_classes") {
      expected = [...new Set(share.sharedClassIds)].filter((id) => owner.includes(id));
    }
    assert.deepEqual(a.classIds, expected);
    assert.equal(a.colleagues, share.sharedWithColleagues && policy.allowColleagueShare);
    for (const id of a.classIds) assert.ok(share.sharedClassIds.includes(id), "subset of stored");
    const dropped =
      (share.sharedWithStudents && share.sharedClassIds.some((id) => !a.classIds.includes(id))) ||
      (share.sharedWithColleagues && !a.colleagues);
    assert.equal(isPolicyRestricted(share, a), dropped);
  },
);

check("own_classes keeps only taught classes; disabled keeps none", () => {
  const share = { sharedWithStudents: true, sharedClassIds: [CLASS_POOL[0]!, CLASS_POOL[1]!], sharedWithColleagues: true };
  const own = effectiveAudience(share, { studentShareScope: "own_classes", allowColleagueShare: true, allowCustomLogging: true }, [CLASS_POOL[1]!]);
  assert.deepEqual(own.classIds, [CLASS_POOL[1]]);
  assert.equal(isPolicyRestricted(share, own), true);
  const off = effectiveAudience(share, { studentShareScope: "disabled", allowColleagueShare: false, allowCustomLogging: true }, []);
  assert.deepEqual(off, { classIds: [], colleagues: false });
});
