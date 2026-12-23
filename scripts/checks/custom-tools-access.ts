/**
 * Access check for 老師自訂工具 apps (lib/custom-tools-policy.ts). No test
 * framework and no database: plain fixtures, node:assert, and sift to run the
 * Mongo read filter in memory against the same documents the predicate sees.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/checks/custom-tools-access.ts
 *
 * Exits 1 on the first failed case, naming it; otherwise prints a pass count.
 */
import assert from "node:assert/strict";
import sift from "sift";
import {
  accessSource,
  canCreate,
  parseAssignmentsInput,
  permissionsFor,
  readFilter,
  appSubject,
  type AppRecord,
  type AppViewer,
} from "@/lib/custom-tools-policy";
import { parseSubjectParam, type AppPermissions } from "@/lib/custom-tools";
import { DEFAULT_SHARE_POLICY, STUDENT_SHARE_SCOPES, type SchoolSharePolicy } from "@/lib/share-control";
import type { SubjectValue } from "@/lib/subjects";

let passes = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passes++;
  } catch (error) {
    console.error(`FAIL  ${name}`);
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

// ---------------------------------------------------------------- fixtures
const hex = (prefix: string, n: number) => `${prefix}${String(n).padStart(24 - prefix.length, "0")}`;
const SA = hex("5c0a", 1); // school A
const SB = hex("5c0b", 2); // school B
const C1 = hex("c1a5", 1); // class at A
const C2 = hex("c1a5", 2); // class at A
const CB = hex("c1a5", 3); // class at B

interface UserFixture {
  id: string;
  role: "admin" | "teacher" | "student";
  schoolId: string | null;
  classIds: string[];
}
const U = {
  AD: { id: hex("ad", 1), role: "admin", schoolId: null, classIds: [] },
  T1: { id: hex("a1", 1), role: "teacher", schoolId: SA, classIds: [C1] }, // creator
  T2: { id: hex("a1", 2), role: "teacher", schoolId: SA, classIds: [C2] }, // colleague
  T3: { id: hex("a1", 3), role: "teacher", schoolId: SA, classIds: [] },
  S1: { id: hex("a5", 1), role: "student", schoolId: SA, classIds: [C1] },
  S2: { id: hex("a5", 2), role: "student", schoolId: SA, classIds: [C2] },
  TB: { id: hex("b1", 1), role: "teacher", schoolId: SB, classIds: [CB] },
  SB: { id: hex("b5", 1), role: "student", schoolId: SB, classIds: [CB] },
} satisfies Record<string, UserFixture>;
const USERS: UserFixture[] = Object.values(U);

const OPEN: SubjectValue[] = ["math", "science"];
function viewer(u: UserFixture, over: Partial<AppViewer> = {}): AppViewer {
  return {
    userId: u.id,
    role: u.role,
    schoolId: u.schoolId,
    classIds: u.classIds,
    subjects: u.role === "admin" ? ["math", "chinese", "english", "science", "humanities"] : OPEN,
    disabledTopics: [],
    ...over,
  };
}

const V = {
  AD: viewer(U.AD),
  T1: viewer(U.T1),
  T2: viewer(U.T2),
  T3: viewer(U.T3),
  S1: viewer(U.S1),
  S2: viewer(U.S2),
  TB: viewer(U.TB),
  SB: viewer(U.SB),
  // Gate closed variants.
  T1_noScience: viewer(U.T1, { subjects: ["math"] }),
  T1_scienceClosed: viewer(U.T1, { disabledTopics: ["science:custom-tools"] }),
  S1_mathClosed: viewer(U.S1, { disabledTopics: ["math:custom-tools"] }),
  T2_noSubjects: viewer(U.T2, { subjects: [] }),
};

/** An app document as stored (ids as hex strings, as after a JSON round trip). */
interface AppDoc {
  _id: string;
  userId: string;
  subject?: SubjectValue;
  sharedWithStudents?: boolean;
  sharedClassIds?: string[];
  sharedWithColleagues?: boolean;
  assignments?: { kind: "user" | "class" | "school"; id: string; roles: ("teacher" | "student")[] }[];
  sharePaused?: boolean;
  shareStartsAt?: Date | null;
  shareEndsAt?: Date | null;
}
const BOTH: ("teacher" | "student")[] = ["teacher", "student"];
let n = 0;
const app = (doc: Omit<AppDoc, "_id">): AppDoc => ({ _id: hex("ee", ++n), ...doc });
const A = {
  mathUnshared: app({ userId: U.T1.id, subject: "math" }),
  legacyClassShare: app({ userId: U.T1.id, sharedWithStudents: true, sharedClassIds: [C1] }),
  sciColleague: app({ userId: U.T1.id, subject: "science", sharedWithColleagues: true }),
  mathShareOff: app({ userId: U.T1.id, subject: "math", sharedWithStudents: false, sharedClassIds: [C1] }),
  sciUserAssign: app({
    userId: U.T1.id,
    subject: "science",
    assignments: [
      { kind: "user", id: U.T3.id, roles: BOTH },
      { kind: "user", id: U.SB.id, roles: BOTH },
    ],
  }),
  mathClassAssignStudents: app({
    userId: U.T1.id,
    subject: "math",
    assignments: [{ kind: "class", id: C2, roles: ["student"] }],
  }),
  adminSchoolAssignTeachers: app({
    userId: U.AD.id,
    subject: "science",
    assignments: [{ kind: "school", id: SB, roles: ["teacher"] }],
  }),
  adminClassAssignTeachers: app({
    userId: U.AD.id,
    subject: "math",
    assignments: [{ kind: "class", id: C1, roles: ["teacher"] }],
  }),
  adminLegacySchoolAssign: app({
    userId: U.AD.id,
    assignments: [{ kind: "school", id: SA, roles: BOTH }],
  }),
  tbClassShare: app({ userId: U.TB.id, subject: "math", sharedWithStudents: true, sharedClassIds: [CB] }),
  // TB shared with C1 while at school A, then moved to school B.
  tbStaleShare: app({ userId: U.TB.id, subject: "math", sharedWithStudents: true, sharedClassIds: [C1] }),
  tbColleague: app({ userId: U.TB.id, subject: "math", sharedWithColleagues: true }),
};
const APPS: [string, AppDoc][] = Object.entries(A);

/** School share policies by school id; a school without an entry has the defaults. */
type Policies = Record<string, SchoolSharePolicy>;
const policyOf = (policies: Policies, schoolId: string | null) =>
  (schoolId ? policies[schoolId] : undefined) ?? { ...DEFAULT_SHARE_POLICY };

/** The owner school's policy and the owner's classes go in with the app (as loadOwners does). */
function record(doc: AppDoc, policies: Policies = {}): AppRecord {
  const owner = USERS.find((u) => u.id === doc.userId);
  const isTeacher = owner?.role === "teacher";
  return {
    subject: doc.subject,
    userId: doc.userId,
    authorSchoolId: isTeacher ? owner.schoolId : null,
    sharedWithStudents: doc.sharedWithStudents,
    sharedClassIds: doc.sharedClassIds,
    sharedWithColleagues: doc.sharedWithColleagues,
    assignments: doc.assignments,
    sharePaused: doc.sharePaused,
    shareStartsAt: doc.shareStartsAt,
    shareEndsAt: doc.shareEndsAt,
    authorSharePolicy: policyOf(policies, owner?.schoolId ?? null),
    authorClassIds: isTeacher ? owner.classIds : [],
  };
}
function colleagues(v: AppViewer): string[] {
  if (!v.schoolId) return [];
  return USERS.filter((u) => u.role === "teacher" && u.schoolId === v.schoolId).map((u) => u.id);
}
function colleagueClasses(v: AppViewer): Record<string, string[]> {
  return Object.fromEntries(
    USERS.filter((u) => u.role === "teacher" && u.schoolId === v.schoolId).map((u) => [u.id, u.classIds]),
  );
}
function perms(v: AppViewer, doc: AppDoc, policies: Policies = {}, now: Date = new Date()): AppPermissions {
  return permissionsFor(v, record(doc, policies), now);
}
/**
 * The filter as the sift oracle needs it: ObjectIds become hex strings (the
 * fixtures hold ids as strings), Date values stay Dates so $lte / $gt compare
 * times. Replaces a JSON round trip, which would turn Dates into strings.
 */
function toSiftable(value: unknown): unknown {
  if (value instanceof Date) return value;
  if (value && typeof value === "object" && (value as { _bsontype?: string })._bsontype === "ObjectId") {
    return String(value);
  }
  if (Array.isArray(value)) return value.map(toSiftable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toSiftable(v)]));
  }
  return value;
}
function listed(
  v: AppViewer,
  doc: AppDoc,
  subject: SubjectValue | "all",
  policies: Policies = {},
  now: Date = new Date(),
): boolean {
  const filter = readFilter(
    v,
    subject,
    { colleagueTeacherIds: colleagues(v), colleagueTeacherClassIds: colleagueClasses(v), sharePolicy: policyOf(policies, v.schoolId) },
    now,
  );
  if (filter === null) return false;
  return sift(toSiftable(filter) as Parameters<typeof sift>[0])(doc);
}
const readers = (doc: AppDoc) =>
  (Object.keys(V) as (keyof typeof V)[]).filter((k) => !k.includes("_") && perms(V[k], doc).canRead).sort();
const READ_ONLY: AppPermissions = { canRead: true, canEdit: false, canDelete: false, canShare: false, canAssign: false };
const NONE: AppPermissions = { canRead: false, canEdit: false, canDelete: false, canShare: false, canAssign: false };
const OWNER: AppPermissions = { canRead: true, canEdit: true, canDelete: true, canShare: true, canAssign: false };
const ALL: AppPermissions = { canRead: true, canEdit: true, canDelete: true, canShare: true, canAssign: true };

// ------------------------------------------------------- acceptance 3 / 5
check("admin has every permission on every app", () => {
  for (const [name, doc] of APPS) assert.deepEqual(perms(V.AD, doc), ALL, name);
});
check("admin can create in every subject", () => {
  for (const s of ["math", "chinese", "english", "science", "humanities"] as const) {
    assert.equal(canCreate(V.AD, s), true, s);
    // Gate does not apply to admins even with no granted subjects.
    assert.equal(canCreate({ ...V.AD, subjects: [] }, s), true, s);
  }
});
check("admin lists every app under all, each under its own subject", () => {
  assert.deepEqual(readFilter(V.AD, "all", { colleagueTeacherIds: [] }), {});
  for (const [name, doc] of APPS) {
    assert.equal(listed(V.AD, doc, "all"), true, name);
    assert.equal(listed(V.AD, doc, appSubject(doc)), true, name);
  }
});
check("admin source: own for admin-created, admin otherwise", () => {
  assert.equal(accessSource(V.AD, record(A.adminSchoolAssignTeachers)), "own");
  assert.equal(accessSource(V.AD, record(A.mathUnshared)), "admin");
});
check("creator reads/edits/deletes/shares own apps, cannot assign", () => {
  for (const doc of [A.mathUnshared, A.legacyClassShare, A.sciColleague, A.mathShareOff, A.sciUserAssign]) {
    assert.deepEqual(perms(V.T1, doc), OWNER, doc._id);
    assert.equal(accessSource(V.T1, record(doc)), "own");
  }
});
check("colleague teacher sees only colleague-shared apps of a current-school creator", () => {
  assert.deepEqual(perms(V.T2, A.sciColleague), READ_ONLY);
  assert.equal(accessSource(V.T2, record(A.sciColleague)), "shared");
  assert.deepEqual(perms(V.T3, A.sciColleague), READ_ONLY);
  assert.deepEqual(perms(V.T2, A.mathUnshared), NONE);
  assert.deepEqual(perms(V.T2, A.legacyClassShare), NONE, "class share is for pupils");
});
check("student sees a class-shared app only in a shared class at the creator's school", () => {
  assert.deepEqual(perms(V.S1, A.legacyClassShare), READ_ONLY);
  assert.equal(accessSource(V.S1, record(A.legacyClassShare)), "shared");
  assert.deepEqual(perms(V.S2, A.legacyClassShare), NONE, "non-shared class");
  assert.deepEqual(perms(V.S1, A.mathShareOff), NONE, "sharing switched off");
  assert.deepEqual(perms(V.S1, A.sciColleague), NONE, "colleague share is for teachers");
  assert.deepEqual(perms(V.SB, A.tbClassShare), READ_ONLY);
  assert.deepEqual(perms(V.S1, A.tbStaleShare), NONE, "creator moved school");
});
check("teacher at another school is denied creator shares", () => {
  assert.deepEqual(perms(V.TB, A.sciColleague), NONE);
  assert.deepEqual(perms(V.TB, A.mathUnshared), NONE);
  assert.deepEqual(perms(V.T1, A.tbColleague), NONE);
});
check("user assignment reaches that account in any role and school", () => {
  assert.deepEqual(perms(V.T3, A.sciUserAssign), READ_ONLY);
  assert.equal(accessSource(V.T3, record(A.sciUserAssign)), "assigned");
  assert.deepEqual(perms(V.SB, A.sciUserAssign), READ_ONLY);
  assert.deepEqual(perms(V.T2, A.sciUserAssign), NONE);
});
check("class assignment respects the role filter", () => {
  assert.deepEqual(perms(V.S2, A.mathClassAssignStudents), READ_ONLY);
  assert.equal(accessSource(V.S2, record(A.mathClassAssignStudents)), "assigned");
  assert.deepEqual(perms(V.T2, A.mathClassAssignStudents), NONE, "T2 teaches C2 but roles=student");
  assert.deepEqual(perms(V.T1, A.adminClassAssignTeachers), READ_ONLY, "T1 teaches C1");
  assert.deepEqual(perms(V.S1, A.adminClassAssignTeachers), NONE, "roles=teacher");
});
check("school assignment respects the role filter", () => {
  assert.deepEqual(perms(V.TB, A.adminSchoolAssignTeachers), READ_ONLY);
  assert.deepEqual(perms(V.SB, A.adminSchoolAssignTeachers), NONE);
  assert.deepEqual(perms(V.T1, A.adminSchoolAssignTeachers), NONE, "other school");
  for (const v of [V.T1, V.T2, V.T3, V.S1, V.S2]) {
    assert.deepEqual(perms(v, A.adminLegacySchoolAssign), READ_ONLY, v.userId);
  }
  assert.deepEqual(perms(V.TB, A.adminLegacySchoolAssign), NONE);
});
check("an unshared app is read by its creator and admins only", () => {
  assert.deepEqual(readers(A.mathUnshared), ["AD", "T1"]);
});
check("gate: subject not granted or topic closed denies even the creator", () => {
  assert.deepEqual(perms(V.T1_noScience, A.sciColleague), NONE);
  assert.deepEqual(perms(V.T1_scienceClosed, A.sciColleague), NONE);
  assert.deepEqual(perms(V.T1_scienceClosed, A.mathUnshared), OWNER, "math still open");
  assert.deepEqual(perms(V.S1_mathClosed, A.legacyClassShare), NONE);
  assert.deepEqual(perms(V.S1_mathClosed, A.adminLegacySchoolAssign), NONE, "assigned apps too");
  assert.equal(readFilter(V.T1_scienceClosed, "science", { colleagueTeacherIds: colleagues(V.T1) }), null);
  assert.equal(readFilter(V.T1_noScience, "science", { colleagueTeacherIds: colleagues(V.T1) }), null);
  assert.equal(readFilter(V.T2_noSubjects, "all", { colleagueTeacherIds: colleagues(V.T2) }), null);
});
check("canCreate: teacher where open, never when closed, never a student", () => {
  assert.equal(canCreate(V.T1, "math"), true);
  assert.equal(canCreate(V.T1, "science"), true);
  assert.equal(canCreate(V.T1, "chinese"), false, "not granted");
  assert.equal(canCreate(V.T1_noScience, "science"), false);
  assert.equal(canCreate(V.T1_scienceClosed, "science"), false);
  assert.equal(canCreate(V.S1, "math"), false);
});
check("legacy no-subject record is math: listed under math and all only", () => {
  for (const doc of [A.legacyClassShare, A.adminLegacySchoolAssign]) {
    for (const v of [V.AD, V.T1, V.S1]) {
      assert.equal(listed(v, doc, "math"), true, `math ${v.userId}`);
      assert.equal(listed(v, doc, "all"), true, `all ${v.userId}`);
      assert.equal(listed(v, doc, "science"), false, `science ${v.userId}`);
    }
  }
  for (const s of ["chinese", "english", "science", "humanities"] as const) {
    assert.equal(listed(V.AD, A.legacyClassShare, s), false, s);
  }
});
check("no subject = math keeps today's lists for a teacher and a pupil", () => {
  const ids = (v: AppViewer) => APPS.filter(([, d]) => listed(v, d, "math")).map(([k]) => k).sort();
  // Teacher: own math tools, plus apps an admin assigned to them.
  assert.deepEqual(ids(V.T1), [
    "adminClassAssignTeachers",
    "adminLegacySchoolAssign",
    "legacyClassShare",
    "mathClassAssignStudents",
    "mathShareOff",
    "mathUnshared",
  ]);
  // Pupil: tools shared with their class by a teacher at their school, plus assignments.
  assert.deepEqual(ids(V.S1), ["adminLegacySchoolAssign", "legacyClassShare"]);
});

// ---------------------------------------- acceptance 4: filter == predicate
check("readFilter (via sift) equals permissionsFor for every viewer x app x subject", () => {
  let cases = 0;
  for (const [vName, v] of Object.entries(V)) {
    for (const [aName, doc] of APPS) {
      const canRead = perms(v, doc).canRead;
      for (const subject of ["math", "science", "all"] as const) {
        const expected = canRead && (subject === "all" || appSubject(doc) === subject);
        assert.equal(listed(v, doc, subject), expected, `${vName} x ${aName} x ${subject}`);
        cases++;
      }
      // accessSource is null exactly when the app is unreadable.
      assert.equal(accessSource(v, record(doc)) !== null, canRead, `source ${vName} x ${aName}`);
    }
  }
  assert.ok(cases >= 400, `only ${cases} cases`);
});

// ------------------------------- share controls and school policy (Req 8.8)
const NOW = new Date(Date.UTC(2027, 0, 15, 8, 0, 0));
const HOUR = 3600_000;
const EARLIER = new Date(NOW.getTime() - HOUR);
const LATER = new Date(NOW.getTime() + HOUR);

check("sift sanity: Date values compare by time with $lte and $gt", () => {
  const f = toSiftable({ at: { $lte: NOW } }) as Parameters<typeof sift>[0];
  assert.equal(sift(f)({ at: EARLIER }), true);
  assert.equal(sift(f)({ at: new Date(NOW.getTime()) }), true);
  assert.equal(sift(f)({ at: LATER }), false);
  const g = toSiftable({ at: { $gt: NOW } }) as Parameters<typeof sift>[0];
  assert.equal(sift(g)({ at: new Date(NOW.getTime()) }), false);
  assert.equal(sift(g)({ at: LATER }), true);
});

/** One owner's share with pupils (C1 taught by T1, C2 not) and colleagues, under each control. */
function controlDocs(owner: string, classes: string[]): Record<string, AppDoc> {
  const share = { userId: owner, subject: "math" as const, sharedWithStudents: true, sharedClassIds: classes, sharedWithColleagues: true };
  return {
    unpaused: app({ ...share, sharePaused: false, shareStartsAt: null, shareEndsAt: null }),
    paused: app({ ...share, sharePaused: true }),
    beforeStart: app({ ...share, shareStartsAt: LATER }),
    atStart: app({ ...share, shareStartsAt: new Date(NOW.getTime()) }),
    atEnd: app({ ...share, shareEndsAt: new Date(NOW.getTime()) }),
    afterEnd: app({ ...share, shareEndsAt: EARLIER }),
    window: app({ ...share, shareStartsAt: EARLIER, shareEndsAt: LATER }),
    legacy: app({ ...share }),
    pausedAssigned: app({
      ...share,
      sharePaused: true,
      assignments: [
        { kind: "class", id: C2, roles: ["student"] },
        { kind: "user", id: U.T3.id, roles: BOTH },
      ],
    }),
    expiredAssigned: app({ ...share, shareEndsAt: EARLIER, assignments: [{ kind: "school", id: SA, roles: ["teacher"] }] }),
  };
}
const CONTROL_DOCS = { ...controlDocs(U.T1.id, [C1, C2]), ...Object.fromEntries(Object.entries(controlDocs(U.TB.id, [CB])).map(([k, d]) => [`tb_${k}`, d])) };
const POLICY_MATRIX: SchoolSharePolicy[] = STUDENT_SHARE_SCOPES.flatMap((scope) =>
  [true, false].map((allowColleagueShare) => ({ studentShareScope: scope, allowColleagueShare, allowCustomLogging: true })),
);

check("readFilter (via sift) equals permissionsFor over the share-control x policy matrix", () => {
  let cases = 0;
  for (const policyA of POLICY_MATRIX) {
    for (const policyB of [DEFAULT_SHARE_POLICY, POLICY_MATRIX[POLICY_MATRIX.length - 1]!]) {
      const policies: Policies = { [SA]: policyA, [SB]: { ...policyB } };
      for (const [vName, v] of Object.entries(V)) {
        for (const [aName, doc] of [...APPS, ...Object.entries(CONTROL_DOCS)]) {
          const canRead = perms(v, doc, policies, NOW).canRead;
          for (const subject of ["math", "all"] as const) {
            const expected = canRead && (subject === "all" || appSubject(doc) === subject);
            assert.equal(
              listed(v, doc, subject, policies, NOW),
              expected,
              `${JSON.stringify(policyA)} ${vName} x ${aName} x ${subject}`,
            );
            cases++;
          }
          assert.equal(accessSource(v, record(doc, policies), NOW) !== null, canRead, `source ${vName} x ${aName}`);
        }
      }
    }
  }
  assert.ok(cases >= 5000, `only ${cases} cases`);
});

check("paused app: hidden from pupils and colleagues, kept for owner and admin", () => {
  const d = CONTROL_DOCS.paused;
  assert.deepEqual(perms(V.S1, d, {}, NOW), NONE);
  assert.deepEqual(perms(V.T2, d, {}, NOW), NONE);
  assert.deepEqual(perms(V.T1, d, {}, NOW), OWNER);
  assert.deepEqual(perms(V.AD, d, {}, NOW), ALL);
  assert.deepEqual(perms(V.S1, CONTROL_DOCS.unpaused, {}, NOW), READ_ONLY);
});

check("share window: start inclusive, end exclusive", () => {
  assert.deepEqual(perms(V.S1, CONTROL_DOCS.beforeStart, {}, NOW), NONE);
  assert.deepEqual(perms(V.S1, CONTROL_DOCS.atStart, {}, NOW), READ_ONLY);
  assert.deepEqual(perms(V.S1, CONTROL_DOCS.atEnd, {}, NOW), NONE);
  assert.deepEqual(perms(V.S1, CONTROL_DOCS.afterEnd, {}, NOW), NONE);
  assert.deepEqual(perms(V.T2, CONTROL_DOCS.window, {}, NOW), READ_ONLY);
});

check("own_classes hides a stored class the owner does not teach; disabled hides all pupil shares", () => {
  const own: Policies = { [SA]: { studentShareScope: "own_classes", allowColleagueShare: true, allowCustomLogging: true } };
  assert.deepEqual(perms(V.S1, CONTROL_DOCS.unpaused, own, NOW), READ_ONLY, "C1 is taught by T1");
  assert.deepEqual(perms(V.S2, CONTROL_DOCS.unpaused, own, NOW), NONE, "C2 is not");
  assert.equal(listed(V.S2, CONTROL_DOCS.unpaused, "math", own, NOW), false);
  const off: Policies = { [SA]: { studentShareScope: "disabled", allowColleagueShare: false, allowCustomLogging: true } };
  assert.deepEqual(perms(V.S1, CONTROL_DOCS.unpaused, off, NOW), NONE);
  assert.deepEqual(perms(V.T2, CONTROL_DOCS.unpaused, off, NOW), NONE, "colleague share off");
  assert.deepEqual(perms(V.T1, CONTROL_DOCS.unpaused, off, NOW), OWNER);
});

check("assignment audiences are unaffected by pause, window and policy", () => {
  const off: Policies = { [SA]: { studentShareScope: "disabled", allowColleagueShare: false, allowCustomLogging: false } };
  assert.deepEqual(perms(V.S2, CONTROL_DOCS.pausedAssigned, off, NOW), READ_ONLY);
  assert.equal(accessSource(V.S2, record(CONTROL_DOCS.pausedAssigned, off), NOW), "assigned");
  assert.deepEqual(perms(V.T3, CONTROL_DOCS.pausedAssigned, off, NOW), READ_ONLY);
  assert.deepEqual(perms(V.T2, CONTROL_DOCS.expiredAssigned, off, NOW), READ_ONLY);
  assert.deepEqual(perms(V.S1, CONTROL_DOCS.pausedAssigned, off, NOW), NONE, "S1 had only the creator share");
});
// ------------------------------------------------- input parsing
check("parseAssignmentsInput: valid input, defaults and user roles", () => {
  const r = parseAssignmentsInput([
    { kind: "school", id: SA },
    { kind: "class", id: C1.toUpperCase(), roles: ["student"] },
    { kind: "user", id: U.T3.id },
  ]);
  assert.ok(r.ok);
  assert.deepEqual(r.value, [
    { kind: "school", id: SA, roles: ["teacher", "student"] },
    { kind: "class", id: C1, roles: ["student"] },
    { kind: "user", id: U.T3.id, roles: ["teacher", "student"] },
  ]);
  const empty = parseAssignmentsInput([]);
  assert.ok(empty.ok);
  assert.deepEqual(empty.value, []);
});
check("parseAssignmentsInput: duplicates merge with roles unioned", () => {
  const r = parseAssignmentsInput([
    { kind: "class", id: C1, roles: ["student"] },
    { kind: "class", id: C1, roles: ["teacher"] },
    { kind: "class", id: C2, roles: ["student"] },
  ]);
  assert.ok(r.ok);
  assert.deepEqual(r.value, [
    { kind: "class", id: C1, roles: ["teacher", "student"] },
    { kind: "class", id: C2, roles: ["student"] },
  ]);
});
check("parseAssignmentsInput: rejects bad kind, bad id, roles on user, bad roles, >500, non-array", () => {
  const badKind = parseAssignmentsInput([{ kind: "group", id: SA }]);
  assert.ok(!badKind.ok);
  assert.deepEqual(badKind.invalid, [{ kind: "group", id: SA }]);
  const badId = parseAssignmentsInput([{ kind: "class", id: "not-an-id" }]);
  assert.ok(!badId.ok);
  assert.deepEqual(badId.invalid, [{ kind: "class", id: "not-an-id" }]);
  assert.ok(!parseAssignmentsInput([{ kind: "class", id: "abcdefghijkl" }]).ok, "12-char string is not a hex id");
  const userRoles = parseAssignmentsInput([{ kind: "user", id: U.T1.id, roles: ["teacher"] }]);
  assert.ok(!userRoles.ok);
  assert.deepEqual(userRoles.invalid, [{ kind: "user", id: U.T1.id }]);
  assert.ok(!parseAssignmentsInput([{ kind: "class", id: C1, roles: [] }]).ok, "empty roles");
  assert.ok(!parseAssignmentsInput([{ kind: "class", id: C1, roles: ["admin"] }]).ok, "unknown role");
  const tooMany = Array.from({ length: 501 }, (_, i) => ({ kind: "user", id: hex("f", i) }));
  assert.ok(!parseAssignmentsInput(tooMany).ok);
  assert.ok(parseAssignmentsInput(tooMany.slice(0, 500)).ok);
  assert.ok(!parseAssignmentsInput({ kind: "user", id: U.T1.id }).ok);
  assert.ok(!parseAssignmentsInput(undefined).ok);
});
check("parseSubjectParam", () => {
  const math = { allowAll: true, fallback: "math" } as const;
  assert.deepEqual(parseSubjectParam(null, math), { ok: true, subject: "math" });
  assert.deepEqual(parseSubjectParam(undefined, math), { ok: true, subject: "math" });
  assert.deepEqual(parseSubjectParam("", math), { ok: true, subject: "math" });
  assert.deepEqual(parseSubjectParam("science", math), { ok: true, subject: "science" });
  assert.deepEqual(parseSubjectParam("all", math), { ok: true, subject: "all" });
  assert.deepEqual(parseSubjectParam("all", { allowAll: false, fallback: "math" }), { ok: false });
  assert.deepEqual(parseSubjectParam("physics", math), { ok: false });
  assert.deepEqual(parseSubjectParam("Math", math), { ok: false });
  assert.deepEqual(parseSubjectParam(3, math), { ok: false });
});

console.log(`custom-tools-access: ${passes} checks passed`);
