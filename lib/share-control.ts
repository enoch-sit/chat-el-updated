// Share control rules for 老師自訂工具 apps: the school share policy, the
// per-app pause / time window / runtime switches, the effective audience and
// the effective share state.
//
// Pure and client-safe: no "server-only", no model import, no process.env and
// no clock read other than `new Date()` parameter defaults. The access policy
// (lib/custom-tools-policy.ts), the share API, the hub API and the share
// dialog all call these same functions, so they can never disagree.

export const STUDENT_SHARE_SCOPES = ["school_classes", "own_classes", "disabled"] as const;
export type StudentShareScope = (typeof STUDENT_SHARE_SCOPES)[number];

export interface SchoolSharePolicy {
  studentShareScope: StudentShareScope;
  allowColleagueShare: boolean;
  allowCustomLogging: boolean;
}

export const DEFAULT_SHARE_POLICY: Readonly<SchoolSharePolicy> = Object.freeze({
  studentShareScope: "school_classes",
  allowColleagueShare: true,
  allowCustomLogging: true,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A plain object (prototype Object.prototype or null), e.g. a parsed JSON body. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isScope(value: unknown): value is StudentShareScope {
  return typeof value === "string" && (STUDENT_SHARE_SCOPES as readonly string[]).includes(value);
}

/** Each field: the stored value when it has the right type, else the default. */
export function resolveSharePolicy(raw: unknown): SchoolSharePolicy {
  const r = isRecord(raw) ? raw : {};
  return {
    studentShareScope: isScope(r.studentShareScope) ? r.studentShareScope : DEFAULT_SHARE_POLICY.studentShareScope,
    allowColleagueShare:
      typeof r.allowColleagueShare === "boolean" ? r.allowColleagueShare : DEFAULT_SHARE_POLICY.allowColleagueShare,
    allowCustomLogging:
      typeof r.allowCustomLogging === "boolean" ? r.allowCustomLogging : DEFAULT_SHARE_POLICY.allowCustomLogging,
  };
}

export interface ShareControls {
  sharePaused: boolean;
  shareStartsAt: Date | null;
  shareEndsAt: Date | null;
  speechEnabled: boolean;
  customLoggingEnabled: boolean;
}

export const DEFAULT_SHARE_CONTROLS: Readonly<ShareControls> = Object.freeze({
  sharePaused: false,
  shareStartsAt: null,
  shareEndsAt: null,
  speechEnabled: true,
  customLoggingEnabled: true,
});

/** A Date from a Date, an ISO string or epoch ms; null for anything else. */
export function toDateOrNull(value: unknown): Date | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? new Date(value.getTime()) : null;
  if (typeof value === "string" && value.trim() !== "") {
    const t = Date.parse(value);
    return Number.isFinite(t) ? new Date(t) : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value);
  return null;
}

/**
 * Share controls of a stored app. `.lean()` reads skip schema defaults, so a
 * missing or wrongly typed field reads as its default.
 */
export function resolveShareControls(doc: Partial<Record<keyof ShareControls, unknown>> | null | undefined): ShareControls {
  const d = doc ?? {};
  return {
    sharePaused: typeof d.sharePaused === "boolean" ? d.sharePaused : DEFAULT_SHARE_CONTROLS.sharePaused,
    shareStartsAt: toDateOrNull(d.shareStartsAt),
    shareEndsAt: toDateOrNull(d.shareEndsAt),
    speechEnabled: typeof d.speechEnabled === "boolean" ? d.speechEnabled : DEFAULT_SHARE_CONTROLS.speechEnabled,
    customLoggingEnabled:
      typeof d.customLoggingEnabled === "boolean" ? d.customLoggingEnabled : DEFAULT_SHARE_CONTROLS.customLoggingEnabled,
  };
}

/** What the owner set: pupils in classes and teachers at the owner's school. */
export interface CreatorShare {
  sharedWithStudents: boolean;
  sharedClassIds: string[];
  sharedWithColleagues: boolean;
}

export interface EffectiveAudience {
  classIds: string[];
  colleagues: boolean;
}

export type ShareState = "private" | "paused" | "scheduled" | "expired" | "active";
export const SHARE_STATES: readonly ShareState[] = ["private", "paused", "scheduled", "expired", "active"];

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

/**
 * The creator share after the owner's school policy: classes stay in stored
 * order with no duplicates; under own_classes only classes the owner teaches
 * remain; under disabled (or with pupil sharing off) none.
 */
export function effectiveAudience(
  share: CreatorShare,
  policy: SchoolSharePolicy,
  ownerClassIds: readonly string[],
): EffectiveAudience {
  let classIds: string[] = [];
  if (share.sharedWithStudents) {
    if (policy.studentShareScope === "school_classes") classIds = unique(share.sharedClassIds);
    else if (policy.studentShareScope === "own_classes") {
      const taught = new Set(ownerClassIds);
      classIds = unique(share.sharedClassIds).filter((id) => taught.has(id));
    }
  }
  return { classIds, colleagues: share.sharedWithColleagues && policy.allowColleagueShare };
}

/** True when the policy removes a stored class or the stored colleague switch. */
export function isPolicyRestricted(share: CreatorShare, audience: EffectiveAudience): boolean {
  if (share.sharedWithColleagues && !audience.colleagues) return true;
  if (share.sharedWithStudents) {
    const kept = new Set(audience.classIds);
    if (share.sharedClassIds.some((id) => !kept.has(id))) return true;
  }
  return false;
}

/** Start inclusive, end exclusive, null = unbounded. */
export function inShareWindow(c: Pick<ShareControls, "shareStartsAt" | "shareEndsAt">, now: Date): boolean {
  const t = now.getTime();
  if (c.shareStartsAt && c.shareStartsAt.getTime() > t) return false;
  if (c.shareEndsAt && c.shareEndsAt.getTime() <= t) return false;
  return true;
}

/** Creator share may grant access right now: not paused and inside the window. */
export function creatorShareLive(c: ShareControls, now: Date): boolean {
  return !c.sharePaused && inShareWindow(c, now);
}

/**
 * private > paused > scheduled > expired > active. Admin assignments are not
 * an input: they never change the state.
 */
export function effectiveShareState(audience: EffectiveAudience, c: ShareControls, now: Date = new Date()): ShareState {
  if (audience.classIds.length === 0 && !audience.colleagues) return "private";
  if (c.sharePaused) return "paused";
  if (c.shareStartsAt && c.shareStartsAt.getTime() > now.getTime()) return "scheduled";
  if (c.shareEndsAt && c.shareEndsAt.getTime() <= now.getTime()) return "expired";
  return "active";
}

/** Speech is allowed when the app has it on, or the caller may edit the app (owner, admins). */
export function speechRuntimeAllowed(c: Pick<ShareControls, "speechEnabled">, canEdit: boolean): boolean {
  return c.speechEnabled || canEdit;
}

/**
 * Custom logging stores events only for a saved app with logging on, when the
 * owner's school allows it and, if the caller has a school, so does the
 * caller's (callerPolicy is null for admins).
 */
export function effectiveCustomLogging(i: {
  saved: boolean;
  controls: Pick<ShareControls, "customLoggingEnabled">;
  ownerPolicy: SchoolSharePolicy;
  callerPolicy: SchoolSharePolicy | null;
}): boolean {
  return (
    i.saved &&
    i.controls.customLoggingEnabled &&
    i.ownerPolicy.allowCustomLogging &&
    (i.callerPolicy === null || i.callerPolicy.allowCustomLogging)
  );
}

// ------------------------------------------------------------ share PATCH

export type SharePatchField =
  | "sharedWithStudents"
  | "classIds"
  | "sharedWithColleagues"
  | "paused"
  | "startsAt"
  | "endsAt"
  | "speechEnabled"
  | "customLoggingEnabled";

export const SHARE_PATCH_FIELDS: readonly SharePatchField[] = [
  "sharedWithStudents",
  "classIds",
  "sharedWithColleagues",
  "paused",
  "startsAt",
  "endsAt",
  "speechEnabled",
  "customLoggingEnabled",
];

export interface StoredShare extends CreatorShare, ShareControls {}

/** ISO 8601 date-time with a required offset (`Z` or `±hh:mm`). */
export const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** A Date for an ISO_DATE_TIME string, else null. */
export function parseIsoDateTime(value: unknown): Date | null {
  if (typeof value !== "string" || !ISO_DATE_TIME.test(value)) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t) : null;
}

/** The share event `changes` object: only these keys, class count instead of ids. */
export interface ShareChanges {
  sharedWithStudents?: boolean;
  classCount?: number;
  sharedWithColleagues?: boolean;
  sharePaused?: boolean;
  shareStartsAt?: string | null;
  shareEndsAt?: string | null;
  speechEnabled?: boolean;
  customLoggingEnabled?: boolean;
}

export type SharePatchResult =
  | { ok: true; update: Partial<StoredShare>; next: StoredShare; changes: ShareChanges }
  | { ok: false; status: 400 | 403; code: "validation" | "policy_restricted"; message: string };

export const SHARE_MESSAGES = {
  required: "sharedWithStudents is required",
  colleaguesBoolean: "sharedWithColleagues must be a boolean",
  chooseClasses: "請選擇要分享的班別",
  needSchoolClass: "請選擇最少一個本校班別",
  boolean: (field: string) => `${field} must be a boolean`,
  dateTime: (field: string) => `${field} must be null or an ISO 8601 date-time with an offset`,
  endInPast: "分享結束時間必須在現在之後",
  startBeforeEnd: "分享開始時間必須早於結束時間",
  studentsDisabled: "學校政策不允許分享給學生",
  colleaguesDisabled: "學校政策不允許分享給本校老師",
  loggingDisabled: "學校政策不允許自訂記錄",
} as const;

const sameTime = (a: Date | null, b: Date | null) => (a === null ? b === null : b !== null && a.getTime() === b.getTime());

function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const id of sa) if (!sb.has(id)) return false;
  return true;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** One key per changed field; class ids are summarized as a count. */
export function shareChanges(stored: StoredShare, next: StoredShare): ShareChanges {
  const c: ShareChanges = {};
  if (stored.sharedWithStudents !== next.sharedWithStudents) c.sharedWithStudents = next.sharedWithStudents;
  if (!sameIdSet(stored.sharedClassIds, next.sharedClassIds)) c.classCount = unique(next.sharedClassIds).length;
  if (stored.sharedWithColleagues !== next.sharedWithColleagues) c.sharedWithColleagues = next.sharedWithColleagues;
  if (stored.sharePaused !== next.sharePaused) c.sharePaused = next.sharePaused;
  if (!sameTime(stored.shareStartsAt, next.shareStartsAt)) c.shareStartsAt = iso(next.shareStartsAt);
  if (!sameTime(stored.shareEndsAt, next.shareEndsAt)) c.shareEndsAt = iso(next.shareEndsAt);
  if (stored.speechEnabled !== next.speechEnabled) c.speechEnabled = next.speechEnabled;
  if (stored.customLoggingEnabled !== next.customLoggingEnabled) c.customLoggingEnabled = next.customLoggingEnabled;
  return c;
}

/**
 * Validate a share PATCH body against the stored state and the owner's school
 * policy. The first failing rule decides the response; nothing is returned to
 * store on failure. Only supplied fields change, and `update` holds only
 * fields whose value differs from `stored`.
 */
export function parseSharePatch(input: {
  body: unknown;
  stored: StoredShare;
  policy: SchoolSharePolicy;
  /** Already limited to classes the owner teaches under own_classes. */
  shareableClassIds: readonly string[];
  now: Date;
}): SharePatchResult {
  const { body, stored, policy, shareableClassIds, now } = input;
  const bad = (message: string): SharePatchResult => ({ ok: false, status: 400, code: "validation", message });
  const restricted = (message: string): SharePatchResult => ({
    ok: false,
    status: 403,
    code: "policy_restricted",
    message,
  });

  // Rule 1: a plain object with at least one recognized field.
  if (!isPlainObject(body)) return bad(SHARE_MESSAGES.required);
  const has = (f: SharePatchField) => body[f] !== undefined;
  if (!SHARE_PATCH_FIELDS.some(has)) return bad(SHARE_MESSAGES.required);

  // Rule 2: types.
  if (has("sharedWithStudents") && typeof body.sharedWithStudents !== "boolean") {
    return bad(SHARE_MESSAGES.boolean("sharedWithStudents"));
  }
  if (has("sharedWithColleagues") && typeof body.sharedWithColleagues !== "boolean") {
    return bad(SHARE_MESSAGES.colleaguesBoolean);
  }
  for (const f of ["paused", "speechEnabled", "customLoggingEnabled"] as const) {
    if (has(f) && typeof body[f] !== "boolean") return bad(SHARE_MESSAGES.boolean(f));
  }
  let startsAt: Date | null | undefined;
  let endsAt: Date | null | undefined;
  if (has("startsAt")) {
    if (body.startsAt === null) startsAt = null;
    else {
      const d = parseIsoDateTime(body.startsAt);
      if (!d) return bad(SHARE_MESSAGES.dateTime("startsAt"));
      startsAt = d;
    }
  }
  if (has("endsAt")) {
    if (body.endsAt === null) endsAt = null;
    else {
      const d = parseIsoDateTime(body.endsAt);
      if (!d) return bad(SHARE_MESSAGES.dateTime("endsAt"));
      endsAt = d;
    }
  }
  if (has("classIds") && !Array.isArray(body.classIds)) return bad(SHARE_MESSAGES.chooseClasses);

  // Rule 3: a supplied end must be in the future.
  if (endsAt && endsAt.getTime() <= now.getTime()) return bad(SHARE_MESSAGES.endInPast);

  // Rule 4: the resulting window must be non-empty.
  const nextStart = startsAt !== undefined ? startsAt : stored.shareStartsAt;
  const nextEnd = endsAt !== undefined ? endsAt : stored.shareEndsAt;
  if (nextStart && nextEnd && nextStart.getTime() >= nextEnd.getTime()) return bad(SHARE_MESSAGES.startBeforeEnd);

  // Rule 5: turning on an option the school policy disallows. A value
  // re-sent unchanged is never a transition.
  if (body.sharedWithStudents === true && !stored.sharedWithStudents && policy.studentShareScope === "disabled") {
    return restricted(SHARE_MESSAGES.studentsDisabled);
  }
  if (body.sharedWithColleagues === true && !stored.sharedWithColleagues && !policy.allowColleagueShare) {
    return restricted(SHARE_MESSAGES.colleaguesDisabled);
  }
  if (body.customLoggingEnabled === true && !stored.customLoggingEnabled && !policy.allowCustomLogging) {
    return restricted(SHARE_MESSAGES.loggingDisabled);
  }

  // Rules 6 to 8: pupils and classes.
  let nextClassIds = stored.sharedClassIds;
  if (body.sharedWithStudents === true) {
    if (!Array.isArray(body.classIds)) return bad(SHARE_MESSAGES.chooseClasses);
    const allowed = new Set(shareableClassIds);
    const picked = unique(body.classIds.filter((id): id is string => typeof id === "string" && allowed.has(id)));
    if (picked.length === 0) return bad(SHARE_MESSAGES.needSchoolClass);
    if (!sameIdSet(picked, stored.sharedClassIds)) nextClassIds = picked;
  }

  const next: StoredShare = {
    sharedWithStudents: has("sharedWithStudents") ? (body.sharedWithStudents as boolean) : stored.sharedWithStudents,
    sharedClassIds: nextClassIds,
    sharedWithColleagues: has("sharedWithColleagues")
      ? (body.sharedWithColleagues as boolean)
      : stored.sharedWithColleagues,
    sharePaused: has("paused") ? (body.paused as boolean) : stored.sharePaused,
    shareStartsAt: nextStart,
    shareEndsAt: nextEnd,
    speechEnabled: has("speechEnabled") ? (body.speechEnabled as boolean) : stored.speechEnabled,
    customLoggingEnabled: has("customLoggingEnabled")
      ? (body.customLoggingEnabled as boolean)
      : stored.customLoggingEnabled,
  };

  // Rule 9: only changed fields.
  const update: Partial<StoredShare> = {};
  if (next.sharedWithStudents !== stored.sharedWithStudents) update.sharedWithStudents = next.sharedWithStudents;
  if (next.sharedClassIds !== stored.sharedClassIds) update.sharedClassIds = next.sharedClassIds;
  if (next.sharedWithColleagues !== stored.sharedWithColleagues) update.sharedWithColleagues = next.sharedWithColleagues;
  if (next.sharePaused !== stored.sharePaused) update.sharePaused = next.sharePaused;
  if (!sameTime(next.shareStartsAt, stored.shareStartsAt)) update.shareStartsAt = next.shareStartsAt;
  if (!sameTime(next.shareEndsAt, stored.shareEndsAt)) update.shareEndsAt = next.shareEndsAt;
  if (next.speechEnabled !== stored.speechEnabled) update.speechEnabled = next.speechEnabled;
  if (next.customLoggingEnabled !== stored.customLoggingEnabled) update.customLoggingEnabled = next.customLoggingEnabled;

  return { ok: true, update, next, changes: shareChanges(stored, next) };
}

// ------------------------------------------------------- share response

export interface ShareableClassInfo {
  id: string;
  name: string;
  academicYear: string;
}

/** GET and PATCH /api/custom-tools/[id]/share. */
export interface ShareSettingsResponse {
  id: string;
  /** Under own_classes: only the classes the owner teaches. */
  classes: ShareableClassInfo[];
  /** Stored ids that are listed, else the listed classes the owner teaches. */
  selectedClassIds: string[];
  /** Stored ids, for MCP share_html_app output compatibility. */
  sharedClassIds: string[];
  sharedWithStudents: boolean;
  sharedWithColleagues: boolean;
  sharePaused: boolean;
  shareStartsAt: string | null;
  shareEndsAt: string | null;
  speechEnabled: boolean;
  customLoggingEnabled: boolean;
  shareState: ShareState;
  policyRestricted: boolean;
  effectiveAudience: { classIds: string[]; classCount: number; colleagues: boolean };
  /** The owner's school policy. */
  sharePolicy: SchoolSharePolicy;
  /** Server time used for shareState. */
  now: string;
}

export function buildShareSettingsResponse(i: {
  id: string;
  classes: ShareableClassInfo[];
  stored: StoredShare;
  policy: SchoolSharePolicy;
  ownerClassIds: readonly string[];
  now: Date;
}): ShareSettingsResponse {
  const listed = new Set(i.classes.map((c) => c.id));
  const preselect = i.stored.sharedClassIds.length > 0 ? i.stored.sharedClassIds : [...i.ownerClassIds];
  const share: CreatorShare = {
    sharedWithStudents: i.stored.sharedWithStudents,
    sharedClassIds: i.stored.sharedClassIds,
    sharedWithColleagues: i.stored.sharedWithColleagues,
  };
  const audience = effectiveAudience(share, i.policy, i.ownerClassIds);
  return {
    id: i.id,
    classes: i.classes,
    selectedClassIds: unique(preselect).filter((id) => listed.has(id)),
    sharedClassIds: [...i.stored.sharedClassIds],
    sharedWithStudents: i.stored.sharedWithStudents,
    sharedWithColleagues: i.stored.sharedWithColleagues,
    sharePaused: i.stored.sharePaused,
    shareStartsAt: iso(i.stored.shareStartsAt),
    shareEndsAt: iso(i.stored.shareEndsAt),
    speechEnabled: i.stored.speechEnabled,
    customLoggingEnabled: i.stored.customLoggingEnabled,
    shareState: effectiveShareState(audience, i.stored, i.now),
    policyRestricted: isPolicyRestricted(share, audience),
    effectiveAudience: { classIds: audience.classIds, classCount: audience.classIds.length, colleagues: audience.colleagues },
    sharePolicy: { ...i.policy },
    now: i.now.toISOString(),
  };
}

// --------------------------------------------------- school policy input

export type PolicyPatchResult = { ok: true; set: Partial<SchoolSharePolicy> } | { ok: false; message: string };

/** Only fields present in `raw` end up in `set`; unknown keys are ignored. */
export function parseSharePolicyPatch(raw: unknown): PolicyPatchResult {
  if (!isPlainObject(raw)) return { ok: false, message: "appSharePolicy must be an object" };
  const set: Partial<SchoolSharePolicy> = {};
  if (raw.studentShareScope !== undefined) {
    if (!isScope(raw.studentShareScope)) {
      return { ok: false, message: "studentShareScope must be school_classes, own_classes or disabled" };
    }
    set.studentShareScope = raw.studentShareScope;
  }
  for (const key of ["allowColleagueShare", "allowCustomLogging"] as const) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== "boolean") return { ok: false, message: `${key} must be a boolean` };
      set[key] = raw[key];
    }
  }
  return { ok: true, set };
}
