// Feature: teacher-app-hub-logs-share, Property 27: Hub lists partition the readable apps
import assert from "node:assert/strict";
import fc from "fast-check";
import { accessSource, permissionsFor } from "@/lib/custom-tools-policy";
import { buildHubResponse, classifyHubDocs, hubOwnIds, type HubDoc, type HubOwner } from "@/lib/app-hub/build";
import { effectiveAudience, effectiveCustomLogging, effectiveShareState, isPolicyRestricted, resolveShareControls } from "@/lib/share-control";
import { prop } from "../speech/harness";
import { arbAppDoc, arbNow, arbPolicies, ownerOf, policyOf, toRecord, USERS, viewerOf, type AppDoc, type Policies } from "./fakes";

function owners(policies: Policies): Map<string, HubOwner> {
  return new Map(
    Object.values(USERS).map((u) => [
      u.id,
      {
        name: u.name,
        authorSchoolId: u.role === "teacher" ? u.schoolId : null,
        classIds: u.role === "teacher" ? u.classIds : [],
        sharePolicy: policyOf(policies, u.schoolId),
      },
    ]),
  );
}

const toHubDoc = (d: AppDoc): HubDoc => ({ ...d, icon: "Variable", iconBg: "bg-blue-500", updatedAt: new Date(0) });

const SHARED_KEYS = ["group", "icon", "iconBg", "id", "ownerName", "source", "sub", "subject", "title", "updatedAt"].sort();

prop(
  "mine = readable own apps, shared = readable shared/assigned apps, with Share_Control values at now",
  fc.tuple(
    fc.uniqueArray(arbAppDoc, { maxLength: 12, selector: (d) => d._id }),
    arbPolicies,
    arbNow,
    fc.constantFrom(USERS.T1!, USERS.T2!, USERS.T3!, USERS.TB!),
  ),
  ([docs, policies, now, teacher]) => {
    const viewer = viewerOf(teacher);
    const own = owners(policies);
    const classified = classifyHubDocs(viewer, docs.map(toHubDoc), own, now);
    const res = buildHubResponse({
      classified,
      callerPolicy: policyOf(policies, viewer.schoolId),
      counts: new Map(hubOwnIds(classified).map((id) => [id, { api: 1, apiErrors: 0, custom: 2, customErrors: 1 }])),
      now,
    });
    const expectMine = docs.filter((d) => accessSource(viewer, toRecord(d, policies), now) === "own").map((d) => d._id);
    const expectShared = docs
      .filter((d) => {
        const s = accessSource(viewer, toRecord(d, policies), now);
        return s === "shared" || s === "assigned";
      })
      .map((d) => d._id);
    assert.deepEqual(res.mine.map((m) => m.id), expectMine);
    assert.deepEqual(res.shared.map((s) => s.id), expectShared);
    for (const item of res.mine) {
      const d = docs.find((x) => x._id === item.id)!;
      const owner = ownerOf(d)!;
      const share = { sharedWithStudents: !!d.sharedWithStudents, sharedClassIds: d.sharedClassIds ?? [], sharedWithColleagues: !!d.sharedWithColleagues };
      const audience = effectiveAudience(share, policyOf(policies, owner.schoolId), owner.classIds);
      const c = resolveShareControls(d);
      assert.equal(item.shareState, effectiveShareState(audience, c, now));
      assert.equal(item.policyRestricted, isPolicyRestricted(share, audience));
      assert.deepEqual(item.audience, { classCount: audience.classIds.length, colleagues: audience.colleagues });
      assert.equal(
        item.runtime.customLoggingEffective,
        effectiveCustomLogging({ saved: true, controls: c, ownerPolicy: policyOf(policies, owner.schoolId), callerPolicy: policyOf(policies, viewer.schoolId) }),
      );
      assert.deepEqual(item.logCounts, { api: 1, apiErrors: 0, custom: 2, customErrors: 1 });
      assert.ok(!("html" in item));
    }
    for (const item of res.shared) {
      assert.deepEqual(Object.keys(item).sort(), SHARED_KEYS);
      assert.ok(permissionsFor(viewer, toRecord(docs.find((x) => x._id === item.id)!, policies), now).canRead);
    }
    assert.equal(res.now, now.toISOString());
  },
  { numRuns: 300 },
);
