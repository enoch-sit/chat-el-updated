import mongoose from "mongoose";
import {
  jsonError,
  loadAppForViewer,
  parseAssignments,
  resolveAppViewer,
  type LeanTool,
} from "@/lib/custom-tools-server";
import { CUSTOM_TOOLS_TOPIC } from "@/lib/custom-tools";
import { SUBJECT_LABELS, type SubjectValue } from "@/lib/subjects";
import { effectiveDisabledTopics, topicKey } from "@/lib/topics";
import { Class } from "@/models/Class";
import { CustomTool } from "@/models/CustomTool";
import { School } from "@/models/School";
import { User } from "@/models/User";

type Context = { params: Promise<{ id: string }> };
type Oid = mongoose.Types.ObjectId;
type Assignment = NonNullable<LeanTool["assignments"]>[number];

// Admin assignments. This lives here rather than under /api/admin because
// proxy.ts gates /api/admin on the cookie role; the handler checks the
// database role itself (`canAssign`), so token callers from the remote MCP
// reach it too.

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

/** GET /api/custom-tools/[id]/assignments: the admin's audience list with labels and warnings. */
export async function GET(_req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const loaded = await loadAppForViewer(resolved.viewer, (await params).id);
    if (!loaded.ok) return loaded.response;
    if (!loaded.perms.canAssign) return jsonError("僅管理員可指派應用", 403, "forbidden");
    return Response.json(
      await describe(loaded.doc.subject ?? "math", loaded.doc.assignments ?? []),
    );
  } catch (error) {
    console.error("[custom-tools/assignments] GET error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}

/**
 * PUT /api/custom-tools/[id]/assignments  { assignments: [{ kind, id, roles? }] }
 *
 * Replaces the list. Every id must exist; otherwise nothing is saved and the
 * unknown ones are listed in `invalid`.
 */
export async function PUT(req: Request, { params }: Context) {
  try {
    const resolved = await resolveAppViewer();
    if (!resolved.ok) return resolved.response;
    const loaded = await loadAppForViewer(resolved.viewer, (await params).id);
    if (!loaded.ok) return loaded.response;
    if (!loaded.perms.canAssign) return jsonError("僅管理員可指派應用", 403, "forbidden");
    const body = (await req.json().catch(() => null)) as { assignments?: unknown } | null;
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
    return Response.json(await describe(doc.subject ?? "math", doc.assignments ?? []));
  } catch (error) {
    console.error("[custom-tools/assignments] PUT error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
