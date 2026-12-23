// Feature: azure-speech-teacher-apps, Property 8: Speech authorization agrees with the custom-tools policy
import assert from "node:assert/strict";
import fc from "fast-check";
import { accessSource, canCreate, permissionsFor, type AppRecord, type AppViewer } from "@/lib/custom-tools-policy";
import { handleSpeechTts } from "@/lib/speech/handlers";
import type { SubjectValue } from "@/lib/subjects";
import { ALL_SUBJECTS, bodyJson, makeFakeDeps, ttsRequest } from "./fakes";
import { propAsync } from "./harness";

const hex = (p: string, n: number) => `${p}${String(n).padStart(24 - p.length, "0")}`;
const schools = [hex("5c", 1), hex("5c", 2)];
const classes = [hex("c1", 1), hex("c1", 2), hex("c1", 3)];
const users = [hex("a1", 1), hex("a1", 2), hex("a5", 1), hex("ad", 1)];
const APP_ID = hex("e0", 1);

const subjectArb = fc.constantFrom(...ALL_SUBJECTS);
const viewerArb: fc.Arbitrary<AppViewer> = fc.record({
  userId: fc.constantFrom(...users),
  role: fc.constantFrom("admin", "teacher", "student" as const),
  schoolId: fc.option(fc.constantFrom(...schools), { nil: null }),
  classIds: fc.subarray(classes),
  subjects: fc.subarray(ALL_SUBJECTS) as fc.Arbitrary<SubjectValue[]>,
  disabledTopics: fc.subarray(ALL_SUBJECTS.map((s) => `${s}:custom-tools`)),
});
const appArb: fc.Arbitrary<AppRecord> = fc.record({
  subject: subjectArb,
  userId: fc.constantFrom(...users),
  authorSchoolId: fc.option(fc.constantFrom(...schools), { nil: null }),
  sharedWithStudents: fc.boolean(),
  sharedClassIds: fc.subarray(classes),
  sharedWithColleagues: fc.boolean(),
  assignments: fc.array(
    fc.oneof(
      fc.record({ kind: fc.constant("user" as const), id: fc.constantFrom(...users), roles: fc.constant(["teacher", "student"] as ("teacher" | "student")[]) }),
      fc.record({ kind: fc.constant("class" as const), id: fc.constantFrom(...classes), roles: fc.subarray(["teacher", "student"] as ("teacher" | "student")[], { minLength: 1 }) }),
      fc.record({ kind: fc.constant("school" as const), id: fc.constantFrom(...schools), roles: fc.subarray(["teacher", "student"] as ("teacher" | "student")[], { minLength: 1 }) }),
    ),
    { maxLength: 3 },
  ),
});

propAsync(
  "P8 allow iff the custom-tools policy allows; appId denials are 404, draft denials 403",
  fc.record({
    viewer: viewerArb,
    app: fc.option(appArb, { nil: null }),
    useAppId: fc.boolean(),
    clientSubject: subjectArb,
  }),
  async ({ viewer, app, useAppId, clientSubject }) => {
    const store = app ? { [APP_ID]: app } : {};
    const { deps, spies } = makeFakeDeps({ viewer, store });
    const body = useAppId
      ? { text: "hi", locale: "en-US", appId: APP_ID, subject: clientSubject }
      : { text: "hi", locale: "en-US", subject: clientSubject };
    const res = await handleSpeechTts(ttsRequest(body), deps);
    if (useAppId) {
      const allowed = !!app && permissionsFor(viewer, app).canRead && accessSource(viewer, app) !== null;
      if (allowed) {
        assert.equal(res.status, 200);
        assert.equal(spies.recorded[0]!.subject, app!.subject ?? "math");
      } else {
        assert.equal(res.status, 404);
        assert.equal((await bodyJson(res)).code, "not_found");
      }
      assert.notEqual(res.status, 403);
    } else {
      if (canCreate(viewer, clientSubject)) {
        assert.equal(res.status, 200);
        assert.equal(spies.recorded[0]!.subject, clientSubject);
      } else {
        assert.equal(res.status, 403);
        assert.equal((await bodyJson(res)).code, "forbidden");
      }
    }
  },
  { numRuns: 300 },
);
