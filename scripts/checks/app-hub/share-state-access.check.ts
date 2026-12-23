// Feature: teacher-app-hub-logs-share, Property 5: Share state agrees with the access policy
import assert from "node:assert/strict";
import fc from "fast-check";
import { permissionsFor, type AppRecord, type AppViewer } from "@/lib/custom-tools-policy";
import { effectiveAudience, effectiveShareState, resolveShareControls } from "@/lib/share-control";
import { prop } from "../speech/harness";
import { arbClassIds, arbControlsAndNow, arbCreatorShare, arbPolicy } from "./arbitraries";
import { ALL_SUBJECTS, SCHOOL_A } from "./fakes";

const OWNER_ID = "a10000000000000000000001";
const COLLEAGUE_ID = "a10000000000000000000002";

prop(
  "state is active iff a pupil in a stored class or a colleague can read the app",
  fc.tuple(arbCreatorShare, arbPolicy, arbClassIds, arbControlsAndNow),
  ([share, policy, ownerClasses, { c, now }]) => {
    const app: AppRecord = {
      subject: "english",
      userId: OWNER_ID,
      authorSchoolId: SCHOOL_A,
      ...share,
      ...c,
      authorSharePolicy: policy,
      authorClassIds: ownerClasses,
    };
    const base = { schoolId: SCHOOL_A, subjects: ALL_SUBJECTS, disabledTopics: [] };
    const population: AppViewer[] = [
      ...share.sharedClassIds.map((cls, i) => ({
        ...base,
        userId: `a5${String(i).padStart(22, "0")}`,
        role: "student" as const,
        classIds: [cls],
      })),
      { ...base, userId: COLLEAGUE_ID, role: "teacher", classIds: [] },
    ];
    const anyReader = population.some((v) => permissionsFor(v, app, now).canRead);
    const state = effectiveShareState(effectiveAudience(share, policy, ownerClasses), resolveShareControls(c), now);
    assert.equal(state === "active", anyReader, `state=${state}`);
  },
  { numRuns: 400 },
);
