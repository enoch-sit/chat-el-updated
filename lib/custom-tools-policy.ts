// Who may do what with a 老師自訂工具 app. The single place these rules live.
//
// `permissionsFor` is the rule; `readFilter` is the same rule as a MongoDB
// filter, so a list query returns exactly the apps `permissionsFor` would let
// the caller read. scripts/checks/custom-tools-access.ts runs both over one
// fixture matrix (the filter through sift) and fails if they ever disagree, so
// change them together.
//
// No "server-only" import on purpose: the check script loads this file with
// tsx. Nothing here touches the database; callers resolve the inputs.
//
// Creator share (pupils in classes, colleagues) also depends on the app's
// share controls (pause, start and end time) and the owner's school share
// policy, all from lib/share-control.ts. Every function takes `now`, so one
// response uses one time. Owners, admins and admin assignments are never
// affected by those controls.

import mongoose from "mongoose";
import { SUBJECTS, type SubjectValue } from "@/lib/subjects";
import { topicKey } from "@/lib/topics";
import {
  creatorShareLive,
  effectiveAudience,
  resolveShareControls,
  resolveSharePolicy,
  type SchoolSharePolicy,
} from "@/lib/share-control";
import {
  CUSTOM_TOOLS_TOPIC,
  type AppAudienceRole,
  type AppPermissions,
  type AppSource,
  type AppTargetKind,
} from "@/lib/custom-tools";
import type { UserRole } from "@/models/User";

/** The caller, as read from the database for this request. */
export interface AppViewer {
  userId: string;
  role: UserRole;
  /** Null for admins. */
  schoolId: string | null;
  /** `User.classes` as strings (classes taught, for a teacher). */
  classIds: string[];
  /** Subjects the caller may access now (school ∩ user grant). */
  subjects: SubjectValue[];
  /** Effective `subject:topic` blocklist, including default-closed topics. */
  disabledTopics: string[];
}

export interface AppAssignmentRecord {
  kind: AppTargetKind;
  id: string;
  roles: AppAudienceRole[];
}

/** One app as the policy sees it. Ids are strings. */
export interface AppRecord {
  /** Missing on records written before subjects existed; means math. */
  subject?: SubjectValue;
  /** The creator. */
  userId: string;
  /**
   * The creator's CURRENT school, and only while the creator's role is
   * teacher; null otherwise. Resolved by the caller.
   */
  authorSchoolId: string | null;
  sharedWithStudents?: boolean;
  sharedClassIds?: string[];
  sharedWithColleagues?: boolean;
  assignments?: AppAssignmentRecord[];
  /** Share controls; missing = defaults (not paused, no window). */
  sharePaused?: boolean;
  shareStartsAt?: Date | null;
  shareEndsAt?: Date | null;
  /** The owner's school share policy, resolved by the caller. Missing = defaults. */
  authorSharePolicy?: Partial<SchoolSharePolicy> | null;
  /** The owner's User.classes; used only under own_classes. Missing = []. */
  authorClassIds?: string[];
}

const NONE: AppPermissions = {
  canRead: false,
  canEdit: false,
  canDelete: false,
  canShare: false,
  canAssign: false,
};

const ALL: AppPermissions = {
  canRead: true,
  canEdit: true,
  canDelete: true,
  canShare: true,
  canAssign: true,
};

export function appSubject(app: Pick<AppRecord, "subject">): SubjectValue {
  return app.subject ?? "math";
}

/**
 * The per-subject gate: the subject is granted and its custom-tools topic is
 * open for the caller's school (exactly `requireTopicApi`). Admins bypass it.
 */
export function subjectGateOpen(viewer: AppViewer, subject: SubjectValue): boolean {
  if (viewer.role === "admin") return true;
  return (
    viewer.subjects.includes(subject) &&
    !viewer.disabledTopics.includes(topicKey(subject, CUSTOM_TOOLS_TOPIC))
  );
}

/** Admins anywhere; teachers where the gate is open; never students. */
export function canCreate(viewer: AppViewer, subject: SubjectValue): boolean {
  if (viewer.role === "admin") return true;
  return viewer.role === "teacher" && subjectGateOpen(viewer, subject);
}

function isCreator(viewer: AppViewer, app: AppRecord): boolean {
  return viewer.role === "teacher" && app.userId === viewer.userId;
}

/**
 * Creator share, limited to the creator's current school, while sharing is
 * not paused and `now` is inside the share window, and only for the audience
 * the owner's school policy leaves.
 */
function sharedWith(viewer: AppViewer, app: AppRecord, now: Date): boolean {
  if (app.authorSchoolId === null || app.authorSchoolId !== viewer.schoolId) return false;
  if (viewer.role !== "student" && viewer.role !== "teacher") return false;
  if (!creatorShareLive(resolveShareControls(app), now)) return false;
  const audience = effectiveAudience(
    {
      sharedWithStudents: !!app.sharedWithStudents,
      sharedClassIds: app.sharedClassIds ?? [],
      sharedWithColleagues: !!app.sharedWithColleagues,
    },
    resolveSharePolicy(app.authorSharePolicy),
    app.authorClassIds ?? [],
  );
  if (viewer.role === "student") {
    const classes = new Set(viewer.classIds);
    return audience.classIds.some((id) => classes.has(id));
  }
  return audience.colleagues;
}

function assignedTo(viewer: AppViewer, app: AppRecord): boolean {
  const role = viewer.role as AppAudienceRole;
  return (app.assignments ?? []).some((a) => {
    if (a.kind === "user") return a.id === viewer.userId;
    if (a.kind === "class") return viewer.classIds.includes(a.id) && a.roles.includes(role);
    if (a.kind === "school") {
      return viewer.schoolId !== null && a.id === viewer.schoolId && a.roles.includes(role);
    }
    return false;
  });
}

/** The single source of truth for what the caller may do with one app. */
export function permissionsFor(viewer: AppViewer, app: AppRecord, now: Date = new Date()): AppPermissions {
  if (viewer.role === "admin") return { ...ALL };
  if (!subjectGateOpen(viewer, appSubject(app))) return { ...NONE };
  if (isCreator(viewer, app)) {
    return { canRead: true, canEdit: true, canDelete: true, canShare: true, canAssign: false };
  }
  if (sharedWith(viewer, app, now) || assignedTo(viewer, app)) return { ...NONE, canRead: true };
  return { ...NONE };
}

/** Why the caller can read the app (`own` > `admin` > `assigned` > `shared`), or null. */
export function accessSource(viewer: AppViewer, app: AppRecord, now: Date = new Date()): AppSource | null {
  if (!permissionsFor(viewer, app, now).canRead) return null;
  if (app.userId === viewer.userId) return "own";
  if (viewer.role === "admin") return "admin";
  if (assignedTo(viewer, app)) return "assigned";
  return "shared";
}

type Filter = Record<string, unknown>;

function subjectClause(subjects: SubjectValue[]): Filter {
  const clauses: Filter[] = [{ subject: { $in: subjects } }];
  // Legacy records have no subject and count as math.
  if (subjects.includes("math")) clauses.push({ subject: { $exists: false } });
  return { $or: clauses };
}

const oid = (id: string) => new mongoose.Types.ObjectId(id);

/**
 * The filter form of `creatorShareLive`: not paused (missing = false), start
 * at or before `now` (inclusive), end after `now` (exclusive); missing or null
 * bounds are open.
 */
function live(now: Date): Filter {
  return {
    sharePaused: { $ne: true },
    $and: [
      { $or: [{ shareStartsAt: { $exists: false } }, { shareStartsAt: null }, { shareStartsAt: { $lte: now } }] },
      { $or: [{ shareEndsAt: { $exists: false } }, { shareEndsAt: null }, { shareEndsAt: { $gt: now } }] },
    ],
  };
}

/**
 * The MongoDB filter for "apps this caller may read" in one subject or in
 * `"all"` of them. Null means nothing is readable (the gate is closed), so
 * the caller can skip the query.
 *
 * `colleagueTeacherIds` = ids of the users whose role is teacher at
 * `viewer.schoolId` (empty when it is null). Matching a creator against that
 * list is the filter form of `authorSchoolId === viewer.schoolId`. Because
 * creator share only reaches the owner's own school, the viewer's school
 * policy (`sharePolicy`) is the owner's school policy wherever it matters,
 * and `colleagueTeacherClassIds[t]` (classes each colleague teaches, needed
 * only under own_classes) is the owner's `authorClassIds`.
 */
export function readFilter(
  viewer: AppViewer,
  subject: SubjectValue | "all",
  ctx: {
    colleagueTeacherIds: string[];
    colleagueTeacherClassIds?: Record<string, string[]>;
    sharePolicy?: Partial<SchoolSharePolicy> | null;
  },
  now: Date = new Date(),
): Filter | null {
  const open =
    subject === "all"
      ? SUBJECTS.map((s) => s.value).filter((s) => subjectGateOpen(viewer, s))
      : subjectGateOpen(viewer, subject)
        ? [subject]
        : [];
  if (open.length === 0) return null;
  const subjectPart =
    subject !== "all"
      ? subject === "math"
        ? { $or: [{ subject: "math" }, { subject: { $exists: false } }] }
        : { subject }
      : subjectClause(open);
  if (viewer.role === "admin") return subject === "all" ? {} : subjectPart;

  const policy = resolveSharePolicy(ctx.sharePolicy);
  const liveNow = live(now);
  const audience: Filter[] = [];
  if (viewer.role === "teacher") {
    audience.push({ userId: viewer.userId });
    if (policy.allowColleagueShare) {
      audience.push({ userId: { $in: ctx.colleagueTeacherIds }, sharedWithColleagues: true, ...liveNow });
    }
  }
  if (viewer.role === "student" && viewer.classIds.length > 0) {
    if (policy.studentShareScope === "school_classes") {
      audience.push({
        userId: { $in: ctx.colleagueTeacherIds },
        sharedWithStudents: true,
        sharedClassIds: { $in: viewer.classIds.map(oid) },
        ...liveNow,
      });
    } else if (policy.studentShareScope === "own_classes") {
      // One clause per colleague who teaches at least one of the pupil's
      // classes: only those classes can be in that owner's audience.
      const mine = new Set(viewer.classIds);
      const perOwner: Filter[] = [];
      for (const t of ctx.colleagueTeacherIds) {
        const both = [...new Set(ctx.colleagueTeacherClassIds?.[t] ?? [])].filter((c) => mine.has(c));
        if (both.length > 0) {
          perOwner.push({ userId: t, sharedWithStudents: true, sharedClassIds: { $in: both.map(oid) } });
        }
      }
      if (perOwner.length > 0) audience.push({ $or: perOwner, ...liveNow });
    }
    // disabled: no creator-share clause for pupils.
  }
  const targets: Filter[] = [{ kind: "user", id: oid(viewer.userId) }];
  if (viewer.classIds.length > 0) {
    targets.push({ kind: "class", id: { $in: viewer.classIds.map(oid) }, roles: viewer.role });
  }
  if (viewer.schoolId !== null) {
    targets.push({ kind: "school", id: oid(viewer.schoolId), roles: viewer.role });
  }
  audience.push({ assignments: { $elemMatch: { $or: targets } } });
  return { $and: [subjectPart, { $or: audience }] };
}

export const ASSIGNMENTS_MAX = 500;
const TARGET_KINDS: readonly AppTargetKind[] = ["user", "class", "school"];
const AUDIENCE_ROLES: readonly AppAudienceRole[] = ["teacher", "student"];
const OBJECT_ID = /^[0-9a-f]{24}$/i;

export type ParsedAssignments =
  | { ok: true; value: AppAssignmentRecord[] }
  | { ok: false; error: string; invalid: { kind: string; id: string }[] };

/**
 * Shape-check an admin's assignment list (the `assignments` value of the PUT
 * body). Duplicates of one `kind + id` are merged with their roles unioned;
 * `roles` defaults to both and may not be given for a user target (stored as
 * both). Whether the ids exist is checked by the caller.
 */
export function parseAssignmentsInput(input: unknown): ParsedAssignments {
  if (!Array.isArray(input)) return { ok: false, error: "assignments 必須是陣列", invalid: [] };
  if (input.length > ASSIGNMENTS_MAX) {
    return { ok: false, error: `指派對象最多 ${ASSIGNMENTS_MAX} 個`, invalid: [] };
  }
  const merged = new Map<string, AppAssignmentRecord>();
  const invalid: { kind: string; id: string }[] = [];
  let error: string | null = null;
  const reject = (entry: Record<string, unknown>, message: string) => {
    invalid.push({ kind: String(entry.kind ?? ""), id: String(entry.id ?? "") });
    error ??= message;
  };
  for (const raw of input) {
    const entry = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const kind = entry.kind;
    if (typeof kind !== "string" || !(TARGET_KINDS as readonly string[]).includes(kind)) {
      reject(entry, "指派類型無效");
      continue;
    }
    if (typeof entry.id !== "string" || !OBJECT_ID.test(entry.id) || !mongoose.isValidObjectId(entry.id)) {
      reject(entry, "指派對象 ID 無效");
      continue;
    }
    let roles: AppAudienceRole[] = [...AUDIENCE_ROLES];
    if (entry.roles !== undefined) {
      if (kind === "user") {
        reject(entry, "指派給用戶時不可設定角色");
        continue;
      }
      if (
        !Array.isArray(entry.roles) ||
        entry.roles.length === 0 ||
        !entry.roles.every((r) => (AUDIENCE_ROLES as readonly unknown[]).includes(r))
      ) {
        reject(entry, "角色必須是 teacher 及／或 student");
        continue;
      }
      roles = AUDIENCE_ROLES.filter((r) => (entry.roles as unknown[]).includes(r));
    }
    const id = entry.id.toLowerCase();
    const key = `${kind}:${id}`;
    const prev = merged.get(key);
    if (prev) {
      prev.roles = AUDIENCE_ROLES.filter((r) => prev.roles.includes(r) || roles.includes(r));
    } else {
      merged.set(key, { kind: kind as AppTargetKind, id, roles });
    }
  }
  if (error !== null) return { ok: false, error, invalid };
  return { ok: true, value: [...merged.values()] };
}
