import "server-only";
import mongoose from "mongoose";
import { after } from "next/server";
import {
  colleagueTeachers,
  gateDenied,
  jsonError,
  loadAppForViewer,
  loadOwners,
  ownerOf,
  parseAssignments,
  parseToolFields,
  runtimeContextFor,
  storedShareOf,
  subjectFromRequest,
  SUMMARY_FIELDS,
  toAppRecord,
  toItem,
  toSummary,
  type LeanTool,
  type RuntimeContext,
} from "@/lib/custom-tools-server";
import {
  accessSource,
  canCreate,
  permissionsFor,
  readFilter,
  subjectGateOpen,
  type AppViewer,
} from "@/lib/custom-tools-policy";
import { CUSTOM_TOOL_DEFAULT_COLOR, CUSTOM_TOOL_DEFAULT_ICON, CUSTOM_TOOLS_TOPIC } from "@/lib/custom-tools";
import { shareableClasses, type ShareableClass } from "@/lib/diagram-sharing";
import { appChangedFields, buildManagementEvent } from "@/lib/app-logs/api-log-record";
import { deferApiLog, deleteAppLogs, viewerActor } from "@/lib/app-logs/api-log";
import {
  buildShareSettingsResponse,
  DEFAULT_SHARE_CONTROLS,
  parseSharePatch,
  type SchoolSharePolicy,
  type StoredShare,
} from "@/lib/share-control";
import { loadSharePolicy } from "@/lib/share-control-server";
import type { GenerateAppDeps } from "@/lib/html-app-generation";
import { HTML_GEN_DEPLOYMENT, htmlGenModel } from "@/lib/html-generation-core";
import { getLocale } from "@/lib/i18n/server";
import { connectDB } from "@/lib/mongodb";
import type { SessionPayload } from "@/lib/session";
import { SUBJECT_LABELS, SUBJECTS, type SubjectValue } from "@/lib/subjects";
import { effectiveDisabledTopics, topicKey } from "@/lib/topics";
import { recordTokenUsage } from "@/lib/token-usage";
import { Class } from "@/models/Class";
import { CustomTool } from "@/models/CustomTool";
import { School } from "@/models/School";
import { User, type Subject, type UserRole } from "@/models/User";

/**
 * The /api/custom-tools handlers, minus request parsing and viewer
 * resolution. The Next routes call them with the cookie viewer and the remote
 * MCP backend with the token owner, so both apply the same
 * lib/custom-tools-policy.ts rules and return the same responses.
 */

type Oid = mongoose.Types.ObjectId;
type Assignment = NonNullable<LeanTool["assignments"]>[number];

/** What every new app stores: not shared, no assignments, default share controls. */
const NEW_APP_SHARE_FIELDS = {
  sharedWithStudents: false,
  sharedClassIds: [],
  sharedWithColleagues: false,
  assignments: [],
  sharePaused: DEFAULT_SHARE_CONTROLS.sharePaused,
  shareStartsAt: DEFAULT_SHARE_CONTROLS.shareStartsAt,
  shareEndsAt: DEFAULT_SHARE_CONTROLS.shareEndsAt,
  speechEnabled: DEFAULT_SHARE_CONTROLS.speechEnabled,
  customLoggingEnabled: DEFAULT_SHARE_CONTROLS.customLoggingEnabled,
};

/** Which subjects the caller may view and create apps in (GET /api/custom-tools/subjects). */
export async function listSubjects(viewer: AppViewer): Promise<Response> {
  return Response.json({
    items: SUBJECTS.map((s) => ({
      subject: s.value,
      label: s.label,
      canView: subjectGateOpen(viewer, s.value),
      canCreate: canCreate(viewer, s.value),
    })),
  });
}

/** The apps the caller may read in one subject or `all` (GET /api/custom-tools). */
export async function listApps(viewer: AppViewer, subjectParam: unknown): Promise<Response> {
  const subject = subjectFromRequest(subjectParam, {
    allowAll: true,
    fallback: "math",
  });
  if (!subject.ok) return subject.response;
  if (subject.subject !== "all") {
    const denied = gateDenied(viewer, subject.subject);
    if (denied) return denied;
  }
  const now = new Date();
  const [colleagues, policy] =
    viewer.role === "admin"
      ? [{ ids: [], classIds: {} }, null]
      : await Promise.all([colleagueTeachers(viewer.schoolId), loadSharePolicy(viewer.schoolId)]);
  const filter = readFilter(
    viewer,
    subject.subject,
    { colleagueTeacherIds: colleagues.ids, colleagueTeacherClassIds: colleagues.classIds, sharePolicy: policy },
    now,
  );
  if (!filter) return Response.json({ items: [] });
  const rt: RuntimeContext = { now, callerPolicy: viewer.schoolId ? policy : null };
  const docs = await CustomTool.find(filter)
    .sort({ subject: 1, group: 1, title: 1 })
    .select(SUMMARY_FIELDS)
    .lean<LeanTool[]>();
  const owners = await loadOwners(
    docs.map((d) => d.userId),
    { withSchoolNames: viewer.role === "admin" },
  );
  const items = docs.flatMap((doc) => {
    const owner = ownerOf(owners, doc.userId);
    const record = toAppRecord(doc, owner);
    const perms = permissionsFor(viewer, record, now);
    const source = accessSource(viewer, record, now);
    // The filter and the predicate are proven equal; this only guards drift.
    if (!perms.canRead || !source) return [];
    return [toSummary(doc, perms, source, owner, rt)];
  });
  return Response.json({ items });
}

/** Create an app from uploaded HTML (POST /api/custom-tools). */
export async function createApp(viewer: AppViewer, rawBody: unknown): Promise<Response> {
  const body = rawBody as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return jsonError("請求格式錯誤", 400, "validation");
  const parsedSubject = subjectFromRequest(body.subject, { allowAll: false, fallback: "math" });
  if (!parsedSubject.ok) return parsedSubject.response;
  const subject = parsedSubject.subject as SubjectValue;
  if (viewer.role === "student") return jsonError("僅老師或管理員可建立應用", 403, "forbidden");
  if (!canCreate(viewer, subject)) {
    return gateDenied(viewer, subject) ?? jsonError("僅老師或管理員可建立應用", 403, "forbidden");
  }
  const parsed = parseToolFields(body, false);
  if (!parsed.ok) return jsonError(parsed.error, 400, "validation");
  const created = await CustomTool.create({
    icon: CUSTOM_TOOL_DEFAULT_ICON,
    iconBg: CUSTOM_TOOL_DEFAULT_COLOR,
    ...parsed.value,
    subject,
    userId: viewer.userId,
    ...NEW_APP_SHARE_FIELDS,
  });
  const doc = created.toObject() as unknown as LeanTool;
  const now = new Date();
  const owners = await loadOwners([viewer.userId], { withSchoolNames: viewer.role === "admin" });
  const owner = ownerOf(owners, viewer.userId);
  const record = toAppRecord(doc, owner);
  const perms = permissionsFor(viewer, record, now);
  const rt = await runtimeContextFor(viewer, now);
  return Response.json(
    { item: toItem(doc, perms, accessSource(viewer, record, now) ?? "own", owner, rt) },
    { status: 201 },
  );
}

/** One app with its HTML and the caller's permissions (GET /api/custom-tools/[id]). */
export async function getApp(viewer: AppViewer, id: string): Promise<Response> {
  const now = new Date();
  const loaded = await loadAppForViewer(viewer, id, now);
  if (!loaded.ok) return loaded.response;
  const rt = await runtimeContextFor(viewer, now);
  return Response.json({ item: toItem(loaded.doc, loaded.perms, loaded.source, loaded.owner, rt) });
}

/** Edit an app's fields; needs `canEdit` (PATCH /api/custom-tools/[id]). */
export async function updateApp(viewer: AppViewer, id: string, body: unknown): Promise<Response> {
  const now = new Date();
  const loaded = await loadAppForViewer(viewer, id, now);
  if (!loaded.ok) return loaded.response;
  if (!loaded.perms.canEdit) return jsonError("無權修改此應用", 403, "forbidden");
  const parsed = parseToolFields(body, true);
  if (!parsed.ok) return jsonError(parsed.error, 400, "validation");
  const changedFields = appChangedFields(loaded.doc, parsed.value);
  const doc = await CustomTool.findByIdAndUpdate(
    loaded.doc._id,
    { $set: parsed.value },
    { returnDocument: "after" },
  ).lean<LeanTool | null>();
  if (!doc) return jsonError("Not found", 404, "not_found");
  if (changedFields.length > 0) {
    deferApiLog(
      buildManagementEvent({
        appId: String(doc._id),
        subject: doc.subject ?? "math",
        kind: "app",
        operation: "app.update",
        changedFields,
      }),
      viewerActor(viewer),
    );
  }
  const rt = await runtimeContextFor(viewer, now);
  return Response.json({ item: toItem(doc, loaded.perms, loaded.source, loaded.owner, rt) });
}

/** Delete an app and its logs; needs `canDelete` (DELETE /api/custom-tools/[id], MCP delete_html_app). */
export async function deleteApp(viewer: AppViewer, id: string): Promise<Response> {
  const loaded = await loadAppForViewer(viewer, id);
  if (!loaded.ok) return loaded.response;
  if (!loaded.perms.canDelete) return jsonError("無權刪除此應用", 403, "forbidden");
  const doc = await CustomTool.findByIdAndDelete(loaded.doc._id);
  if (!doc) return jsonError("Not found", 404, "not_found");
  deleteAppLogs(String(doc._id));
  return Response.json({ id: String(doc._id), deleted: true });
}

const ADMIN_CREATED = "管理員建立的應用請使用指派";

/**
 * The app, its shareable classes and the owner's school policy, for both
 * share handlers. Under own_classes only the classes the owner teaches are
 * listed (and shareable).
 */
async function loadShareContext(
  viewer: AppViewer,
  id: string,
  now: Date,
): Promise<
  | {
      ok: true;
      doc: LeanTool;
      policy: SchoolSharePolicy;
      classes: ShareableClass[];
      ownerClassIds: string[];
    }
  | { ok: false; response: Response }
> {
  const loaded = await loadAppForViewer(viewer, id, now);
  if (!loaded.ok) return loaded;
  if (!loaded.perms.canShare) return { ok: false, response: jsonError("無權分享此應用", 403, "forbidden") };
  const { schoolId, classes, teacherClassIds } = await shareableClasses(String(loaded.doc.userId));
  if (schoolId === null) return { ok: false, response: jsonError(ADMIN_CREATED, 400, "validation") };
  // loadOwners read the owner's school policy with the owner; it is the same
  // school shareableClasses used.
  const policy = loaded.owner.sharePolicy;
  const ownerClassIds = teacherClassIds.map(String);
  const taught = new Set(ownerClassIds);
  const listed = policy.studentShareScope === "own_classes" ? classes.filter((c) => taught.has(c.id)) : classes;
  return { ok: true, doc: loaded.doc, policy, classes: listed, ownerClassIds };
}

function shareResponse(
  ctx: { policy: SchoolSharePolicy; classes: ShareableClass[]; ownerClassIds: string[] },
  doc: LeanTool,
  stored: StoredShare,
  now: Date,
) {
  return buildShareSettingsResponse({
    id: String(doc._id),
    classes: ctx.classes,
    stored,
    policy: ctx.policy,
    ownerClassIds: ctx.ownerClassIds,
    now,
  });
}

/** The share dialog's data; needs `canShare` (GET /api/custom-tools/[id]/share). */
export async function getAppSharing(viewer: AppViewer, id: string): Promise<Response> {
  const now = new Date();
  const ctx = await loadShareContext(viewer, id, now);
  if (!ctx.ok) return ctx.response;
  return Response.json(shareResponse(ctx, ctx.doc, storedShareOf(ctx.doc), now));
}

/**
 * Change any of pupil / colleague sharing, pause, the share window and the
 * runtime switches; needs `canShare` (PATCH /api/custom-tools/[id]/share).
 * Only supplied fields change. Returns the GET shape plus `id` and
 * `sharedClassIds`.
 */
export async function updateAppSharing(viewer: AppViewer, id: string, rawBody: unknown): Promise<Response> {
  const now = new Date();
  const ctx = await loadShareContext(viewer, id, now);
  if (!ctx.ok) return ctx.response;
  const stored = storedShareOf(ctx.doc);
  const parsed = parseSharePatch({
    body: rawBody,
    stored,
    policy: ctx.policy,
    shareableClassIds: ctx.classes.map((c) => c.id),
    now,
  });
  if (!parsed.ok) return jsonError(parsed.message, parsed.status, parsed.code);
  const update = parsed.update;
  if (Object.keys(update).length === 0) return Response.json(shareResponse(ctx, ctx.doc, stored, now));
  const set: Record<string, unknown> = {};
  if (update.sharedWithStudents !== undefined) set.sharedWithStudents = update.sharedWithStudents;
  if (update.sharedClassIds !== undefined) {
    set.sharedClassIds = update.sharedClassIds.map((cid) => new mongoose.Types.ObjectId(cid));
  }
  if (update.sharedWithColleagues !== undefined) set.sharedWithColleagues = update.sharedWithColleagues;
  if (update.sharePaused !== undefined) set.sharePaused = update.sharePaused;
  if (update.shareStartsAt !== undefined) set.shareStartsAt = update.shareStartsAt;
  if (update.shareEndsAt !== undefined) set.shareEndsAt = update.shareEndsAt;
  if (update.speechEnabled !== undefined) set.speechEnabled = update.speechEnabled;
  if (update.customLoggingEnabled !== undefined) set.customLoggingEnabled = update.customLoggingEnabled;
  const doc = await CustomTool.findByIdAndUpdate(
    ctx.doc._id,
    { $set: set },
    { returnDocument: "after" },
  ).lean<LeanTool | null>();
  if (!doc) return jsonError("Not found", 404, "not_found");
  deferApiLog(
    buildManagementEvent({
      appId: String(doc._id),
      subject: doc.subject ?? "math",
      kind: "share",
      operation: "share.update",
      changes: parsed.changes,
    }),
    viewerActor(viewer),
  );
  return Response.json(shareResponse(ctx, doc, storedShareOf(doc), now));
}
/**
 * Labels each target, flags the ones that no longer exist, and warns about
 * targets whose school has the subject disabled or the topic closed (they
 * would see nothing).
 */
async function describe(subject: SubjectValue, assignments: Assignment[]) {
  const idsOf = (kind: Assignment["kind"]) =>
    assignments.filter((a) => a.kind === kind).map((a) => a.id);
  const [users, classes] = await Promise.all([
    User.find({ _id: { $in: idsOf("user") } })
      .select({ displayName: 1, username: 1, school: 1 })
      .lean<{ _id: Oid; displayName?: string; username: string; school: Oid | null }[]>(),
    Class.find({ _id: { $in: idsOf("class") } })
      .select({ name: 1, academicYear: 1, school: 1 })
      .lean<{ _id: Oid; name: string; academicYear: string; school: Oid }[]>(),
  ]);
  const schoolIds = new Set<string>(idsOf("school").map(String));
  for (const u of users) if (u.school) schoolIds.add(String(u.school));
  for (const c of classes) schoolIds.add(String(c.school));
  const schools = await School.find({ _id: { $in: [...schoolIds] } })
    .select({ name: 1, enabledSubjects: 1, enabledTopics: 1, disabledTopics: 1 })
    .lean<
      {
        _id: Oid;
        name: string;
        enabledSubjects?: string[];
        enabledTopics?: string[];
        disabledTopics?: string[];
      }[]
    >();
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const classById = new Map(classes.map((c) => [String(c._id), c]));
  const schoolById = new Map(schools.map((s) => [String(s._id), s]));
  const topic = topicKey(subject, CUSTOM_TOOLS_TOPIC);
  const warnings: string[] = [];
  const items = assignments.map((a) => {
    const id = String(a.id);
    let label = id;
    let schoolId: string | null = null;
    let missing = true;
    if (a.kind === "user") {
      const u = userById.get(id);
      if (u) {
        missing = false;
        label = `${u.displayName ?? ""} (${u.username})`;
        schoolId = u.school ? String(u.school) : null;
      }
    } else if (a.kind === "class") {
      const c = classById.get(id);
      if (c) {
        missing = false;
        label = `${c.name} ${c.academicYear}`;
        schoolId = String(c.school);
      }
    } else {
      const s = schoolById.get(id);
      if (s) {
        missing = false;
        label = s.name;
        schoolId = id;
      }
    }
    const school = schoolId ? schoolById.get(schoolId) : undefined;
    if (school) {
      if (!(school.enabledSubjects ?? []).includes(subject)) {
        warnings.push(`${label}：學校未開通${SUBJECT_LABELS[subject] ?? subject}`);
      } else if (effectiveDisabledTopics(school.disabledTopics, school.enabledTopics).includes(topic)) {
        warnings.push(`${label}：學校未開放「老師自訂工具」`);
      }
    }
    return {
      kind: a.kind,
      id,
      roles: a.roles ?? [],
      label,
      ...(a.kind !== "school" && school ? { schoolName: school.name } : {}),
      missing,
    };
  });
  return { assignments: items, warnings };
}

/** The admin's audience list with labels and warnings (GET /api/custom-tools/[id]/assignments). */
export async function getAppAssignments(viewer: AppViewer, id: string): Promise<Response> {
  const loaded = await loadAppForViewer(viewer, id);
  if (!loaded.ok) return loaded.response;
  if (!loaded.perms.canAssign) return jsonError("僅管理員可指派應用", 403, "forbidden");
  return Response.json(
    await describe(loaded.doc.subject ?? "math", loaded.doc.assignments ?? []),
  );
}

/** Replace the assignment list (PUT /api/custom-tools/[id]/assignments). */
export async function replaceAppAssignments(viewer: AppViewer, id: string, rawBody: unknown): Promise<Response> {
  const loaded = await loadAppForViewer(viewer, id);
  if (!loaded.ok) return loaded.response;
  if (!loaded.perms.canAssign) return jsonError("僅管理員可指派應用", 403, "forbidden");
  const body = rawBody as { assignments?: unknown } | null;
  if (!body || typeof body !== "object") return jsonError("請求格式錯誤", 400, "validation");
  const parsed = await parseAssignments(body.assignments);
  if (!parsed.ok) {
    return Response.json(
      { error: parsed.error, code: "validation", invalid: parsed.invalid },
      { status: 400 },
    );
  }
  const doc = await CustomTool.findByIdAndUpdate(
    loaded.doc._id,
    { $set: { assignments: parsed.value } },
    { returnDocument: "after" },
  ).lean<LeanTool | null>();
  if (!doc) return jsonError("Not found", 404, "not_found");
  deferApiLog(
    buildManagementEvent({
      appId: String(doc._id),
      subject: doc.subject ?? "math",
      kind: "app",
      operation: "assignments.update",
      targetCount: parsed.value.length,
    }),
    viewerActor(viewer),
  );
  return Response.json(await describe(doc.subject ?? "math", doc.assignments ?? []));
}

/** The caller's item view of a stored app (permissions, source, owner). */
async function itemFor(viewer: AppViewer, doc: LeanTool) {
  const now = new Date();
  const owners = await loadOwners([doc.userId], { withSchoolNames: viewer.role === "admin" });
  const owner = ownerOf(owners, doc.userId);
  const record = toAppRecord(doc, owner);
  const rt = await runtimeContextFor(viewer, now);
  return toItem(doc, permissionsFor(viewer, record, now), accessSource(viewer, record, now) ?? "own", owner, rt);
}

/**
 * The database, Azure and usage wiring for handleGenerateApp. `session` is
 * the caller whose token usage is recorded (read before after() runs).
 */
export function generateAppDeps(opts: {
  resolveViewer: GenerateAppDeps["resolveViewer"];
  session: SessionPayload | null;
}): GenerateAppDeps {
  const { session } = opts;
  return {
    resolveViewer: opts.resolveViewer,
    model: htmlGenModel,
    getLocale,
    async loadEditableApp(viewer, id) {
      const loaded = await loadAppForViewer(viewer, id);
      if (!loaded.ok) return loaded;
      if (!loaded.perms.canEdit) return { ok: false, response: jsonError("無權修改此應用", 403, "forbidden") };
      return {
        ok: true,
        app: {
          id: String(loaded.doc._id),
          subject: loaded.doc.subject ?? "math",
          title: loaded.doc.title,
          html: loaded.doc.html ?? "",
        },
      };
    },
    async createApp(viewer, fields) {
      const created = await CustomTool.create({
        icon: CUSTOM_TOOL_DEFAULT_ICON,
        iconBg: CUSTOM_TOOL_DEFAULT_COLOR,
        title: fields.title,
        html: fields.html,
        subject: fields.subject,
        userId: viewer.userId,
        ...NEW_APP_SHARE_FIELDS,
      });
      return itemFor(viewer, created.toObject() as unknown as LeanTool);
    },
    async updateAppHtml(viewer, id, html, title) {
      // loadEditableApp has already checked canEdit for this id.
      const doc = await CustomTool.findByIdAndUpdate(
        id,
        { $set: { html, ...(title ? { title } : {}) } },
        { returnDocument: "after" },
      ).lean<LeanTool | null>();
      if (!doc) throw new Error(`custom tool ${id} disappeared before saving`);
      // An AI rewrite of a saved app changes its content like PATCH does.
      deferApiLog(
        buildManagementEvent({
          appId: String(doc._id),
          subject: doc.subject ?? "math",
          kind: "app",
          operation: "app.update",
          changedFields: title ? ["html", "title"] : ["html"],
        }),
        viewerActor(viewer),
      );
      return itemFor(viewer, doc);
    },
    recordUsage(subject, usage) {
      after(async () => {
        try {
          await recordTokenUsage({
            session,
            subject,
            topic: `html-app-${subject}`,
            modelName: HTML_GEN_DEPLOYMENT,
            endpoint: "/api/custom-tools/generate",
            usage: await usage,
          });
        } catch (error) {
          // A failed generation never produces usage — do not mask the real error.
          console.error("[custom-tools/generate] usage recording skipped:", error);
        }
      });
    },
  };
}

/**
 * A usage-recording session for a user who has no cookie (the remote MCP
 * token owner). recordTokenUsage re-reads school name and role from the User
 * document; `expiresAt` is unused there.
 */
export async function usageSessionFor(userId: string): Promise<SessionPayload | null> {
  await connectDB();
  const user = await User.findById(userId)
    .select({ username: 1, displayName: 1, role: 1, school: 1, subjects: 1 })
    .lean<{
      _id: Oid;
      username: string;
      displayName?: string;
      role: UserRole;
      school: Oid | null;
      subjects?: Subject[];
    } | null>();
  if (!user) return null;
  return {
    userId,
    username: user.username,
    role: user.role,
    displayName: user.displayName ?? "",
    schoolId: user.school ? String(user.school) : null,
    schoolName: null,
    subjects: user.subjects ?? [],
    expiresAt: new Date(),
  };
}
