import "server-only";
import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { getSubjectAccess, loadSubjectAccessForUser, type SubjectAccess } from "@/lib/subject-access";
import {
  CUSTOM_TOOL_COLORS,
  CUSTOM_TOOL_GROUP_MAX,
  CUSTOM_TOOL_HTML_MAX_BYTES,
  CUSTOM_TOOL_HTML_MAX_LABEL,
  CUSTOM_TOOL_ICONS,
  CUSTOM_TOOL_SUB_MAX,
  CUSTOM_TOOL_TITLE_MAX,
  CUSTOM_TOOLS_TOPIC,
  jsonError,
  parseSubjectParam,
  utf8ByteLength,
  type AppAudienceRole,
  type AppPermissions,
  type AppSource,
  type AppTargetKind,
  type CustomToolItem,
  type CustomToolSummary,
} from "@/lib/custom-tools";
import {
  accessSource,
  parseAssignmentsInput,
  permissionsFor,
  subjectGateOpen,
  type AppRecord,
  type AppViewer,
} from "@/lib/custom-tools-policy";
import {
  DEFAULT_SHARE_POLICY,
  effectiveAudience,
  effectiveCustomLogging,
  effectiveShareState,
  resolveShareControls,
  resolveSharePolicy,
  speechRuntimeAllowed,
  type CreatorShare,
  type SchoolSharePolicy,
  type ShareState,
  type StoredShare,
} from "@/lib/share-control";
import { loadSharePolicy } from "@/lib/share-control-server";
import type { SubjectValue } from "@/lib/subjects";
import { CustomTool } from "@/models/CustomTool";
import { User, type UserRole } from "@/models/User";
import { Class } from "@/models/Class";
import { School } from "@/models/School";

export { CUSTOM_TOOLS_TOPIC, jsonError };

/**
 * The caller for every /api/custom-tools handler. Role, school, subjects and
 * topics come from getSubjectAccess, which reads the database, so a change in
 * 用戶管理 or 學校管理 applies at once instead of when the cookie expires.
 * There is no topic gate here: which subject applies depends on the request
 * (or on the app), and the policy checks it.
 */
export async function resolveAppViewer(): Promise<
  { ok: true; viewer: AppViewer } | { ok: false; response: Response }
> {
  return appViewerFromAccess(await getSubjectAccess());
}

/** The viewer for a user id read from the database (the remote MCP token owner). */
export async function resolveAppViewerForUser(
  userId: string,
): Promise<{ ok: true; viewer: AppViewer } | { ok: false; response: Response }> {
  return appViewerFromAccess(await loadSubjectAccessForUser(userId));
}

/** An AppViewer from already-loaded subject access, or the 401 / 403 response. */
export async function appViewerFromAccess(
  access: SubjectAccess,
): Promise<{ ok: true; viewer: AppViewer } | { ok: false; response: Response }> {
  if (!access.ok) {
    return {
      ok: false,
      response: jsonError(access.message, access.status, access.status === 401 ? "unauthorized" : "forbidden"),
    };
  }
  await connectDB();
  let classIds: string[] = [];
  if (access.role !== "admin") {
    const user = await User.findById(access.userId)
      .select({ classes: 1 })
      .lean<{ classes?: mongoose.Types.ObjectId[] } | null>();
    classIds = (user?.classes ?? []).map(String);
  }
  return {
    ok: true,
    viewer: {
      userId: access.userId,
      role: access.role,
      schoolId: access.schoolId,
      classIds,
      subjects: access.subjects,
      disabledTopics: access.disabledTopics,
    },
  };
}

/** `parseSubjectParam` with the 400 response for an unknown subject. */
export function subjectFromRequest(
  value: unknown,
  opts: { allowAll: boolean; fallback: SubjectValue },
): { ok: true; subject: SubjectValue | "all" } | { ok: false; response: Response } {
  const parsed = parseSubjectParam(value, opts);
  if (!parsed.ok) return { ok: false, response: jsonError("科目無效", 400, "invalid_subject") };
  return parsed;
}

/** The 403 for a closed subject gate, or null when it is open. */
export function gateDenied(viewer: AppViewer, subject: SubjectValue): Response | null {
  if (subjectGateOpen(viewer, subject)) return null;
  if (!viewer.subjects.includes(subject)) return jsonError("無權存取此科目", 403, "topic_closed");
  return jsonError("此主題未開放", 403, "topic_closed");
}

/**
 * Teachers at the school *now*: whose creator shares reach this school. A
 * teacher who moved school drops out, which keeps today's rule that they lose
 * their old audience.
 */
export async function colleagueTeacherIds(schoolId: string | null): Promise<string[]> {
  return (await colleagueTeachers(schoolId)).ids;
}

/**
 * The teachers at the school now, plus the classes each one teaches (needed
 * by readFilter under the own_classes share policy), in one User query.
 */
export async function colleagueTeachers(
  schoolId: string | null,
): Promise<{ ids: string[]; classIds: Record<string, string[]> }> {
  if (!schoolId) return { ids: [], classIds: {} };
  const teachers = await User.find({ role: "teacher", school: schoolId })
    .select({ _id: 1, classes: 1 })
    .lean<{ _id: mongoose.Types.ObjectId; classes?: mongoose.Types.ObjectId[] }[]>();
  const classIds: Record<string, string[]> = {};
  for (const t of teachers) classIds[String(t._id)] = (t.classes ?? []).map(String);
  return { ids: teachers.map((t) => String(t._id)), classIds };
}

export interface OwnerInfo {
  name: string;
  role: UserRole | null;
  schoolId: string | null;
  /** The creator's school while they are a teacher, else null (see AppRecord). */
  authorSchoolId: string | null;
  /** Filled only when asked for (admin views). */
  schoolName?: string;
  /** The owner's User.classes as strings ([] for non-teachers). */
  classIds: string[];
  /** The share policy of the owner's school (defaults without a school). */
  sharePolicy: SchoolSharePolicy;
}

const UNKNOWN_OWNER: OwnerInfo = {
  name: "未知用戶",
  role: null,
  schoolId: null,
  authorSchoolId: null,
  classIds: [],
  sharePolicy: { ...DEFAULT_SHARE_POLICY },
};

/** Creator details for a set of apps, in one User query (plus one School query for admins). */
export async function loadOwners(
  userIds: string[],
  opts: { withSchoolNames: boolean },
): Promise<Map<string, OwnerInfo>> {
  const ids = [...new Set(userIds)].filter((id) => mongoose.isValidObjectId(id));
  const owners = new Map<string, OwnerInfo>();
  if (ids.length === 0) return owners;
  const users = await User.find({ _id: { $in: ids } })
    .select({ displayName: 1, role: 1, school: 1, classes: 1 })
    .lean<
      {
        _id: mongoose.Types.ObjectId;
        displayName?: string;
        role: UserRole;
        school: mongoose.Types.ObjectId | null;
        classes?: mongoose.Types.ObjectId[];
      }[]
    >();
  // One School query for the owners' share policies (and names, for admins).
  const schoolNames = new Map<string, string>();
  const policies = new Map<string, SchoolSharePolicy>();
  const schoolIds = [...new Set(users.filter((u) => u.school).map((u) => String(u.school)))];
  if (schoolIds.length > 0) {
    const schools = await School.find({ _id: { $in: schoolIds } })
      .select({ name: 1, appSharePolicy: 1 })
      .lean<{ _id: mongoose.Types.ObjectId; name: string; appSharePolicy?: unknown }[]>();
    for (const s of schools) {
      schoolNames.set(String(s._id), s.name);
      policies.set(String(s._id), resolveSharePolicy(s.appSharePolicy));
    }
  }
  for (const u of users) {
    const schoolId = u.school ? String(u.school) : null;
    owners.set(String(u._id), {
      name: u.displayName ?? "",
      role: u.role,
      schoolId,
      authorSchoolId: u.role === "teacher" ? schoolId : null,
      ...(opts.withSchoolNames ? { schoolName: schoolId ? (schoolNames.get(schoolId) ?? "") : "" } : {}),
      classIds: u.role === "teacher" ? (u.classes ?? []).map(String) : [],
      sharePolicy: (schoolId ? policies.get(schoolId) : undefined) ?? { ...DEFAULT_SHARE_POLICY },
    });
  }
  return owners;
}

export function ownerOf(owners: Map<string, OwnerInfo>, userId: string): OwnerInfo {
  return owners.get(userId) ?? UNKNOWN_OWNER;
}

export function parseToolId(id: string): mongoose.Types.ObjectId | null {
  return mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : null;
}

/** A CustomTool as read with `.lean()`: defaults are not applied. */
export interface LeanTool {
  _id: mongoose.Types.ObjectId;
  userId: string;
  subject?: SubjectValue;
  title: string;
  sub?: string;
  group?: string;
  icon: string;
  iconBg: string;
  html?: string;
  sharedWithStudents?: boolean;
  sharedClassIds?: mongoose.Types.ObjectId[];
  sharedWithColleagues?: boolean;
  assignments?: { kind: AppTargetKind; id: mongoose.Types.ObjectId; roles: AppAudienceRole[] }[];
  sharePaused?: boolean;
  shareStartsAt?: Date | null;
  shareEndsAt?: Date | null;
  speechEnabled?: boolean;
  customLoggingEnabled?: boolean;
  updatedAt: Date;
}

export function toAppRecord(doc: LeanTool, owner: OwnerInfo): AppRecord {
  const controls = resolveShareControls(doc);
  return {
    subject: doc.subject,
    userId: doc.userId,
    authorSchoolId: owner.authorSchoolId,
    sharedWithStudents: !!doc.sharedWithStudents,
    sharedClassIds: (doc.sharedClassIds ?? []).map(String),
    sharedWithColleagues: !!doc.sharedWithColleagues,
    assignments: (doc.assignments ?? []).map((a) => ({ kind: a.kind, id: String(a.id), roles: a.roles ?? [] })),
    sharePaused: controls.sharePaused,
    shareStartsAt: controls.shareStartsAt,
    shareEndsAt: controls.shareEndsAt,
    authorSharePolicy: owner.sharePolicy,
    authorClassIds: owner.classIds,
  };
}

/** The creator share of a stored app, with ids as strings. */
export function creatorShareOf(doc: LeanTool): CreatorShare {
  return {
    sharedWithStudents: !!doc.sharedWithStudents,
    sharedClassIds: (doc.sharedClassIds ?? []).map(String),
    sharedWithColleagues: !!doc.sharedWithColleagues,
  };
}

/** Creator share plus share controls of a stored app (defaults for missing fields). */
export function storedShareOf(doc: LeanTool): StoredShare {
  return { ...creatorShareOf(doc), ...resolveShareControls(doc) };
}

/**
 * The per-request context for share state and runtime flags: one `now`, and
 * the caller's own school policy (null for admins and callers without a
 * school), which custom logging also needs.
 */
export interface RuntimeContext {
  now: Date;
  callerPolicy: SchoolSharePolicy | null;
}

/** The caller's runtime context; reads the caller's school policy. */
export async function runtimeContextFor(viewer: AppViewer, now: Date = new Date()): Promise<RuntimeContext> {
  return { now, callerPolicy: viewer.schoolId ? await loadSharePolicy(viewer.schoolId) : null };
}

/**
 * One app the caller may read, with what they may do to it. An unreadable or
 * missing app is the same 404, so its existence is not revealed.
 */
export async function loadAppForViewer(
  viewer: AppViewer,
  rawId: string,
  now: Date = new Date(),
): Promise<
  | { ok: true; doc: LeanTool; perms: AppPermissions; source: AppSource; owner: OwnerInfo }
  | { ok: false; response: Response }
> {
  const notFound = { ok: false as const, response: jsonError("Not found", 404, "not_found") };
  const id = parseToolId(rawId);
  if (!id) return notFound;
  const doc = await CustomTool.findById(id).lean<LeanTool | null>();
  if (!doc) return notFound;
  const owners = await loadOwners([doc.userId], { withSchoolNames: viewer.role === "admin" });
  const owner = ownerOf(owners, doc.userId);
  const record = toAppRecord(doc, owner);
  const perms = permissionsFor(viewer, record, now);
  const source = accessSource(viewer, record, now);
  if (!perms.canRead || !source) return notFound;
  return { ok: true, doc, perms, source, owner };
}

/** The app's share state at `now` (owner school policy and classes applied). */
export function shareStateOf(doc: LeanTool, owner: OwnerInfo, now: Date): ShareState {
  const audience = effectiveAudience(creatorShareOf(doc), owner.sharePolicy, owner.classIds);
  return effectiveShareState(audience, resolveShareControls(doc), now);
}

/** Speech and custom logging as they apply to this caller. */
export function runtimeOf(
  doc: LeanTool,
  perms: AppPermissions,
  owner: OwnerInfo,
  rt: RuntimeContext,
): { speech: boolean; customLogging: boolean } {
  const controls = resolveShareControls(doc);
  return {
    speech: speechRuntimeAllowed(controls, perms.canEdit),
    customLogging: effectiveCustomLogging({
      saved: true,
      controls,
      ownerPolicy: owner.sharePolicy,
      callerPolicy: rt.callerPolicy,
    }),
  };
}

export function toSummary(
  doc: LeanTool,
  perms: AppPermissions,
  source: AppSource,
  owner: OwnerInfo,
  rt: RuntimeContext,
): CustomToolSummary {
  return {
    id: String(doc._id),
    subject: doc.subject ?? "math",
    title: doc.title,
    sub: doc.sub ?? "",
    group: doc.group ?? "",
    icon: doc.icon,
    iconBg: doc.iconBg,
    sharedWithStudents: !!doc.sharedWithStudents,
    sharedWithColleagues: !!doc.sharedWithColleagues,
    ownerId: doc.userId,
    ownerName: owner.name,
    ...(owner.schoolName !== undefined ? { ownerSchoolName: owner.schoolName } : {}),
    source,
    permissions: perms,
    ...(perms.canAssign ? { assignmentCount: (doc.assignments ?? []).length } : {}),
    ...(perms.canShare ? { shareState: shareStateOf(doc, owner, rt.now) } : {}),
    updatedAt: new Date(doc.updatedAt).toISOString(),
  };
}

export function toItem(
  doc: LeanTool,
  perms: AppPermissions,
  source: AppSource,
  owner: OwnerInfo,
  rt: RuntimeContext,
): CustomToolItem {
  return {
    ...toSummary(doc, perms, source, owner, rt),
    runtime: runtimeOf(doc, perms, owner, rt),
    html: doc.html ?? "",
  };
}

export const SUMMARY_FIELDS = {
  subject: 1,
  userId: 1,
  title: 1,
  sub: 1,
  group: 1,
  icon: 1,
  iconBg: 1,
  sharedWithStudents: 1,
  sharedClassIds: 1,
  sharedWithColleagues: 1,
  assignments: 1,
  sharePaused: 1,
  shareStartsAt: 1,
  shareEndsAt: 1,
  speechEnabled: 1,
  customLoggingEnabled: 1,
  updatedAt: 1,
} as const;

export interface ToolFields {
  title: string;
  sub: string;
  group: string;
  icon: string;
  iconBg: string;
  html: string;
}

/**
 * Validate the editable fields of a tool. With `partial`, absent fields are
 * left out of the result (for PATCH); otherwise title and html are required.
 * Icon and colour must come from the fixed lists, because both end up in the
 * sidebar's markup. The subject is fixed at create time, so PATCH refuses it.
 */
export function parseToolFields(
  body: unknown,
  partial: boolean,
): { ok: true; value: Partial<ToolFields> } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "請求格式錯誤" };
  const input = body as Record<string, unknown>;
  if (partial && input.subject !== undefined) return { ok: false, error: "科目不可更改" };
  const value: Partial<ToolFields> = {};

  const text = (key: keyof ToolFields, max: number, required: boolean): string | null => {
    const raw = input[key];
    if (raw === undefined) {
      if (required && !partial) return "missing";
      return null;
    }
    if (typeof raw !== "string") return "invalid";
    const trimmed = raw.trim();
    if (required && !trimmed) return "missing";
    if (trimmed.length > max) return "tooLong";
    value[key] = trimmed;
    return null;
  };

  const titleError = text("title", CUSTOM_TOOL_TITLE_MAX, true);
  if (titleError === "missing" || titleError === "invalid") return { ok: false, error: "請輸入工具名稱" };
  if (titleError === "tooLong") return { ok: false, error: `工具名稱最多 ${CUSTOM_TOOL_TITLE_MAX} 字` };
  if (text("sub", CUSTOM_TOOL_SUB_MAX, false)) {
    return { ok: false, error: `簡介最多 ${CUSTOM_TOOL_SUB_MAX} 字` };
  }
  if (text("group", CUSTOM_TOOL_GROUP_MAX, false)) {
    return { ok: false, error: `分組名稱最多 ${CUSTOM_TOOL_GROUP_MAX} 字` };
  }

  if (input.icon !== undefined) {
    if (typeof input.icon !== "string" || !(CUSTOM_TOOL_ICONS as readonly string[]).includes(input.icon)) {
      return { ok: false, error: "圖示無效" };
    }
    value.icon = input.icon;
  }
  if (input.iconBg !== undefined) {
    if (typeof input.iconBg !== "string" || !(CUSTOM_TOOL_COLORS as readonly string[]).includes(input.iconBg)) {
      return { ok: false, error: "顏色無效" };
    }
    value.iconBg = input.iconBg;
  }

  if (input.html !== undefined || !partial) {
    // The HTML is stored exactly as the teacher wrote it, so it is not trimmed.
    if (typeof input.html !== "string" || !input.html.trim()) {
      return { ok: false, error: "請上傳或輸入工具的 HTML" };
    }
    if (utf8ByteLength(input.html) > CUSTOM_TOOL_HTML_MAX_BYTES) {
      return { ok: false, error: `HTML 不可大於 ${CUSTOM_TOOL_HTML_MAX_LABEL}` };
    }
    value.html = input.html;
  }

  return { ok: true, value };
}

export interface StoredAssignment {
  kind: AppTargetKind;
  id: mongoose.Types.ObjectId;
  roles: AppAudienceRole[];
}

/**
 * `parseAssignmentsInput` plus an existence check: one `find` per kind, and
 * any id with no matching User / Class / School is listed in `invalid`.
 */
export async function parseAssignments(
  input: unknown,
): Promise<
  { ok: true; value: StoredAssignment[] } | { ok: false; error: string; invalid: { kind: string; id: string }[] }
> {
  const parsed = parseAssignmentsInput(input);
  if (!parsed.ok) return parsed;
  type IdDoc = { _id: mongoose.Types.ObjectId };
  const find = (kind: AppTargetKind, ids: string[]): Promise<IdDoc[]> => {
    const filter = { _id: { $in: ids } };
    if (kind === "user") return User.find(filter).select({ _id: 1 }).lean<IdDoc[]>().exec();
    if (kind === "class") return Class.find(filter).select({ _id: 1 }).lean<IdDoc[]>().exec();
    return School.find(filter).select({ _id: 1 }).lean<IdDoc[]>().exec();
  };
  const invalid: { kind: string; id: string }[] = [];
  for (const kind of ["user", "class", "school"] as const) {
    const ids = parsed.value.filter((a) => a.kind === kind).map((a) => a.id);
    if (ids.length === 0) continue;
    const found = await find(kind, ids);
    const existing = new Set(found.map((d) => String(d._id)));
    for (const id of ids) if (!existing.has(id)) invalid.push({ kind, id });
  }
  if (invalid.length > 0) return { ok: false, error: "部分指派對象不存在", invalid };
  return {
    ok: true,
    value: parsed.value.map((a) => ({ kind: a.kind, id: new mongoose.Types.ObjectId(a.id), roles: a.roles })),
  };
}
