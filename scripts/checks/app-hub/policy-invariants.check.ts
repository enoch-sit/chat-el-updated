// Feature: teacher-app-hub-logs-share, Property 7: Owners, admins, assignments and the subject gate are unaffected by share controls
import assert from "node:assert/strict";
import fc from "fast-check";
import { permissionsFor, type AppRecord } from "@/lib/custom-tools-policy";
import { prop } from "../speech/harness";
import { arbControls, arbPolicy } from "./arbitraries";
import { arbAppDoc, arbNow, arbPolicies, toRecord, USERS, viewerOf } from "./fakes";

const NONE = { canRead: false, canEdit: false, canDelete: false, canShare: false, canAssign: false };

/** The same app with its share controls, owner policy and time replaced. */
function vary(rec: AppRecord, c: { sharePaused: boolean; shareStartsAt: Date | null; shareEndsAt: Date | null }, policy: AppRecord["authorSharePolicy"]): AppRecord {
  return { ...rec, ...c, authorSharePolicy: policy };
}

prop(
  "owner and admin permissions and assignment reads ignore share controls, policy and time",
  fc.tuple(arbAppDoc, arbPolicies, arbControls, arbPolicy, arbNow, arbNow),
  ([doc, policies, controls, policy, now1, now2]) => {
    const rec = toRecord(doc, policies);
    const plain: AppRecord = { ...rec, sharePaused: false, shareStartsAt: null, shareEndsAt: null, authorSharePolicy: null };
    const varied = vary(rec, controls, policy);
    const admin = viewerOf(USERS.AD!);
    assert.deepEqual(permissionsFor(admin, varied, now1), permissionsFor(admin, plain, now2));
    const owner = Object.values(USERS).find((u) => u.id === doc.userId)!;
    const ov = viewerOf(owner);
    assert.deepEqual(permissionsFor(ov, varied, now1), permissionsFor(ov, plain, now2));
    // Assignment-only reads: drop the creator share, then vary the controls.
    const assignedOnly: AppRecord = { ...rec, sharedWithStudents: false, sharedWithColleagues: false, sharedClassIds: [] };
    for (const u of Object.values(USERS)) {
      const v = viewerOf(u);
      assert.equal(
        permissionsFor(v, vary(assignedOnly, controls, policy), now1).canRead,
        permissionsFor(v, assignedOnly, now2).canRead,
        u.name,
      );
    }
    // A closed gate denies every non-admin under any combination.
    for (const u of Object.values(USERS)) {
      if (u.role === "admin") continue;
      const closed = viewerOf(u, { subjects: [] });
      assert.deepEqual(permissionsFor(closed, varied, now1), NONE, u.name);
    }
  },
  { numRuns: 300 },
);
