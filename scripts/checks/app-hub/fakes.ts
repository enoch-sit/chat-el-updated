// Access fixtures and generators for the app-hub checks. No checks of its own.
//
// Two schools with independently generated share policies, users with
// classes, generated app documents (including legacy documents without share
// controls and apps with admin assignments), and the helpers that turn them
// into the policy's AppRecord and readFilter context exactly as the server
// does (owner school policy and classes with the app; the viewer's school
// policy and colleagues' classes in the filter context).
import fc from "fast-check";
import type { AppRecord, AppViewer } from "@/lib/custom-tools-policy";
import { DEFAULT_SHARE_POLICY, type SchoolSharePolicy } from "@/lib/share-control";
import { SUBJECTS, type SubjectValue } from "@/lib/subjects";
import { arbPolicy, T0 } from "./arbitraries";

const hex = (prefix: string, n: number) => `${prefix}${String(n).padStart(24 - prefix.length, "0")}`;

export const SCHOOL_A = hex("5c0a", 1);
export const SCHOOL_B = hex("5c0b", 2);
export const C1 = hex("c1a5", 1);
export const C2 = hex("c1a5", 2);
export const C3 = hex("c1a5", 3);
export const C4 = hex("c1a5", 4);
export const CB = hex("c1b5", 1);
export const ALL_CLASSES = [C1, C2, C3, C4, CB];

export interface FixtureUser {
  id: string;
  role: "admin" | "teacher" | "student";
  schoolId: string | null;
  classIds: string[];
  name: string;
}

export const USERS: Record<string, FixtureUser> = {
  AD: { id: hex("ad", 1), role: "admin", schoolId: null, classIds: [], name: "Admin" },
  T1: { id: hex("a1", 1), role: "teacher", schoolId: SCHOOL_A, classIds: [C1, C2], name: "T1" },
  T2: { id: hex("a1", 2), role: "teacher", schoolId: SCHOOL_A, classIds: [C3], name: "T2" },
  T3: { id: hex("a1", 3), role: "teacher", schoolId: SCHOOL_A, classIds: [], name: "T3" },
  S1: { id: hex("a5", 1), role: "student", schoolId: SCHOOL_A, classIds: [C1], name: "S1" },
  S2: { id: hex("a5", 2), role: "student", schoolId: SCHOOL_A, classIds: [C3], name: "S2" },
  S3: { id: hex("a5", 3), role: "student", schoolId: SCHOOL_A, classIds: [C2, C4], name: "S3" },
  TB: { id: hex("b1", 1), role: "teacher", schoolId: SCHOOL_B, classIds: [CB], name: "TB" },
  SB: { id: hex("b5", 1), role: "student", schoolId: SCHOOL_B, classIds: [CB], name: "SB" },
};
export const USER_LIST = Object.values(USERS);
const OWNERS = [USERS.T1!, USERS.T2!, USERS.TB!, USERS.AD!];

export const ALL_SUBJECTS: SubjectValue[] = SUBJECTS.map((s) => s.value);

export type Policies = Record<string, SchoolSharePolicy>;

export function viewerOf(u: FixtureUser, over: Partial<AppViewer> = {}): AppViewer {
  return {
    userId: u.id,
    role: u.role,
    schoolId: u.schoolId,
    classIds: u.classIds,
    subjects: ALL_SUBJECTS,
    disabledTopics: [],
    ...over,
  };
}

/** A viewer, sometimes with the math gate closed. */
export const arbViewer: fc.Arbitrary<AppViewer> = fc
  .tuple(fc.constantFrom(...USER_LIST), fc.constantFrom<"open" | "noMath" | "mathClosed">("open", "open", "open", "noMath", "mathClosed"))
  .map(([u, gate]) =>
    viewerOf(
      u,
      gate === "noMath"
        ? { subjects: ALL_SUBJECTS.filter((s) => s !== "math") }
        : gate === "mathClosed"
          ? { disabledTopics: ["math:custom-tools"] }
          : {},
    ),
  );

export const arbPolicies: fc.Arbitrary<Policies> = fc
  .tuple(fc.option(arbPolicy, { nil: undefined }), fc.option(arbPolicy, { nil: undefined }))
  .map(([a, b]) => ({ ...(a ? { [SCHOOL_A]: a } : {}), ...(b ? { [SCHOOL_B]: b } : {}) }));

/** An app document as stored, ids as hex strings, dates as Dates. */
export interface AppDoc {
  _id: string;
  userId: string;
  subject?: SubjectValue;
  title: string;
  sharedWithStudents?: boolean;
  sharedClassIds?: string[];
  sharedWithColleagues?: boolean;
  assignments?: { kind: "user" | "class" | "school"; id: string; roles: ("teacher" | "student")[] }[];
  sharePaused?: boolean;
  shareStartsAt?: Date | null;
  shareEndsAt?: Date | null;
  speechEnabled?: boolean;
  customLoggingEnabled?: boolean;
}

const HOUR = 3600_000;
const arbDate = fc.integer({ min: -3, max: 3 }).map((h) => new Date(T0 + h * HOUR));

const arbAssignment = fc.oneof(
  fc.record({ kind: fc.constant("user" as const), id: fc.constantFrom(...USER_LIST.map((u) => u.id)), roles: fc.constant<("teacher" | "student")[]>(["teacher", "student"]) }),
  fc.record({
    kind: fc.constant("class" as const),
    id: fc.constantFrom(...ALL_CLASSES),
    roles: fc.constantFrom<("teacher" | "student")[][]>(["teacher"], ["student"], ["teacher", "student"]),
  }),
  fc.record({
    kind: fc.constant("school" as const),
    id: fc.constantFrom(SCHOOL_A, SCHOOL_B),
    roles: fc.constantFrom<("teacher" | "student")[][]>(["teacher"], ["student"], ["teacher", "student"]),
  }),
);

let seq = 0;
export const arbAppDoc: fc.Arbitrary<AppDoc> = fc
  .record(
    {
      owner: fc.constantFrom(...OWNERS),
      subject: fc.option(fc.constantFrom<SubjectValue>("math", "english", "science"), { nil: undefined }),
      sharedWithStudents: fc.boolean(),
      sharedClassIds: fc.subarray(ALL_CLASSES),
      sharedWithColleagues: fc.boolean(),
      assignments: fc.array(arbAssignment, { maxLength: 2 }),
      sharePaused: fc.boolean(),
      shareStartsAt: fc.option(arbDate, { nil: null }),
      shareEndsAt: fc.option(arbDate, { nil: null }),
      legacy: fc.boolean(),
      withAssignments: fc.boolean(),
    },
    { requiredKeys: ["owner", "sharedWithStudents", "sharedClassIds", "sharedWithColleagues", "legacy", "withAssignments", "assignments"] },
  )
  .map((r) => {
    seq += 1;
    const doc: AppDoc = {
      _id: hex("ee", seq % 1_000_000),
      userId: r.owner.id,
      title: `App ${seq}`,
      sharedWithStudents: r.sharedWithStudents,
      sharedClassIds: r.sharedClassIds,
      sharedWithColleagues: r.sharedWithColleagues,
      ...(r.subject ? { subject: r.subject } : {}),
      ...(r.withAssignments ? { assignments: r.assignments } : {}),
    };
    if (!r.legacy) {
      if (r.sharePaused !== undefined) doc.sharePaused = r.sharePaused;
      if (r.shareStartsAt !== undefined) doc.shareStartsAt = r.shareStartsAt;
      if (r.shareEndsAt !== undefined) doc.shareEndsAt = r.shareEndsAt;
    }
    return doc;
  });

/** `now` around the generated dates, including the exact hours. */
export const arbNow: fc.Arbitrary<Date> = fc
  .tuple(fc.integer({ min: -4, max: 4 }), fc.constantFrom(-1, 0, 0, 1))
  .map(([h, ms]) => new Date(T0 + h * HOUR + ms));

export function policyOf(policies: Policies, schoolId: string | null): SchoolSharePolicy {
  return (schoolId ? policies[schoolId] : undefined) ?? { ...DEFAULT_SHARE_POLICY };
}

export function ownerOf(doc: { userId: string }): FixtureUser | undefined {
  return USER_LIST.find((u) => u.id === doc.userId);
}

/** As toAppRecord + loadOwners: the owner's school policy and classes travel with the app. */
export function toRecord(doc: AppDoc, policies: Policies): AppRecord {
  const owner = ownerOf(doc);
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

/** As listApps: teachers at the viewer's school now, their classes, the viewer's school policy. */
export function toCtx(viewer: AppViewer, policies: Policies) {
  const teachers = viewer.schoolId ? USER_LIST.filter((u) => u.role === "teacher" && u.schoolId === viewer.schoolId) : [];
  return {
    colleagueTeacherIds: teachers.map((t) => t.id),
    colleagueTeacherClassIds: Object.fromEntries(teachers.map((t) => [t.id, t.classIds])),
    sharePolicy: policyOf(policies, viewer.schoolId),
  };
}

/** ObjectIds to hex strings, Dates kept, for the sift oracle. */
export function toSiftable(value: unknown): unknown {
  if (value instanceof Date) return value;
  if (value && typeof value === "object" && (value as { _bsontype?: string })._bsontype === "ObjectId") return String(value);
  if (Array.isArray(value)) return value.map(toSiftable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toSiftable(v)]));
  }
  return value;
}
