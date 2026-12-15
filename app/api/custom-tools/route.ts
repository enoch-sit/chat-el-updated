import {
  colleagueTeacherIds,
  gateDenied,
  jsonError,
  loadOwners,
  ownerOf,
  parseToolFields,
  resolveAppViewer,
  subjectFromRequest,
  SUMMARY_FIELDS,
  toAppRecord,
  toItem,
  toSummary,
  type LeanTool,
} from "@/lib/custom-tools-server";
import { accessSource, canCreate, permissionsFor, readFilter } from "@/lib/custom-tools-policy";
import { CUSTOM_TOOL_DEFAULT_COLOR, CUSTOM_TOOL_DEFAULT_ICON } from "@/lib/custom-tools";
import type { SubjectValue } from "@/lib/subjects";
import { CustomTool } from "@/models/CustomTool";

/**
 * GET /api/custom-tools?subject=<subject|all>
 *
 * The apps the caller may read in one subject (absent = math, as before
 * subjects existed) or in every subject whose gate is open (`all`). Who sees
 * what is decided in lib/custom-tools-policy.ts; each summary carries the
 * caller's `permissions` and `source`. The HTML is left out; the workspace
 * fetches it per app from /api/custom-tools/[id].
 */
export async function GET(req: Request) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const { viewer } = resolved;
    const subject = subjectFromRequest(new URL(req.url).searchParams.get("subject"), {
      allowAll: true,
      fallback: "math",
    });
    if (!subject.ok) return subject.response;
    if (subject.subject !== "all") {
      const denied = gateDenied(viewer, subject.subject);
      if (denied) return denied;
    }
    const colleagues = viewer.role === "admin" ? [] : await colleagueTeacherIds(viewer.schoolId);
    const filter = readFilter(viewer, subject.subject, { colleagueTeacherIds: colleagues });
    if (!filter) return Response.json({ items: [] });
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
      const perms = permissionsFor(viewer, record);
      const source = accessSource(viewer, record);
      // The filter and the predicate are proven equal; this only guards drift.
      if (!perms.canRead || !source) return [];
      return [toSummary(doc, perms, source, owner)];
    });
    return Response.json({ items });
  } catch (error) {
    console.error("[custom-tools] GET error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}

/**
 * POST /api/custom-tools  { subject?, title, html, sub?, group?, icon?, iconBg? }
 *
 * Create an app by uploading HTML. Admins and teachers (where the subject's
 * custom-tools topic is open); starts unshared and unassigned.
 */
export async function POST(req: Request) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const { viewer } = resolved;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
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
      sharedWithStudents: false,
      sharedClassIds: [],
      sharedWithColleagues: false,
      assignments: [],
    });
    const doc = created.toObject() as unknown as LeanTool;
    const owners = await loadOwners([viewer.userId], { withSchoolNames: viewer.role === "admin" });
    const owner = ownerOf(owners, viewer.userId);
    const record = toAppRecord(doc, owner);
    const perms = permissionsFor(viewer, record);
    return Response.json(
      { item: toItem(doc, perms, accessSource(viewer, record) ?? "own", owner) },
      { status: 201 },
    );
  } catch (error) {
    console.error("[custom-tools] POST error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
