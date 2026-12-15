import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { getSession } from "@/lib/session";
import { getSubjectAccess, requireTopicApi } from "@/lib/subject-access";
import { pickShareableClassIds, shareableClasses } from "@/lib/diagram-sharing";
import {
  diagramWriteDenial,
  saveHtmlContent,
  type SavedChatMessage,
} from "@/lib/html-content-server";
import { HtmlContent } from "@/models/HtmlContent";
import { User } from "@/models/User";

export async function POST(req: Request) {
  try {
    // Topic gate plus teacher-only, shared with the remote MCP tool
    // (lib/html-content-server.ts). The role is read from the database.
    const access = await getSubjectAccess();
    const denial = diagramWriteDenial(access);
    if (denial || !access.ok) {
      return new Response(JSON.stringify({ error: denial?.message ?? "未登錄" }), {
        status: denial?.status ?? 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = (await req.json()) as {
      toolKey?: string;
      title?: string;
      html?: string;
      chatMessages?: SavedChatMessage[];
      sharedWithStudents?: boolean;
    };

    if (!body.title || !body.html) {
      return new Response(JSON.stringify({ error: "title and html are required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    return Response.json(
      await saveHtmlContent(access.userId, {
        title: body.title,
        html: body.html,
        toolKey: body.toolKey,
        chatMessages: body.chatMessages,
        sharedWithStudents: body.sharedWithStudents,
      }),
    );
  } catch (error) {
    console.error("[html-content] Error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}

/**
 * What a student may open among shared tools, in two parts:
 *
 *  - Chosen classes (`sharedClassIds` present): the student sits in one of the
 *    chosen classes, and the author is a teacher at the student's school right
 *    now. The school check is what stops a teacher who moved school from
 *    keeping an audience at the old one; the chosen classes were checked
 *    against the author's school when they were saved.
 *
 *  - Legacy records (no `sharedClassIds`, shared before classes could be
 *    chosen): the older rule, same school and at least one class in common
 *    with the author, the same "shares a class" rule that scopes 查看學生數據
 *    in lib/teacher-data-access.ts, pointed the other way. It stays derived
 *    from the accounts, so moving a teacher or student in 用戶管理 still changes
 *    who sees these.
 *
 * An empty array is the safe answer for a student with no school or no class:
 * `$in: []` matches nothing, whereas omitting the condition would match
 * everything.
 */
async function studentScope(studentId: string): Promise<Record<string, unknown>> {
  const nothing = { sharedWithStudents: true, userId: { $in: [] } };

  const student = await User.findById(studentId)
    .select({ school: 1, classes: 1 })
    .lean<{ school: mongoose.Types.ObjectId | null; classes?: mongoose.Types.ObjectId[] } | null>();

  const classIds = student?.classes ?? [];
  if (!student?.school || classIds.length === 0) return nothing;

  const teachers = await User.find({ role: "teacher", school: student.school })
    .select({ _id: 1, classes: 1 })
    .lean<{ _id: mongoose.Types.ObjectId; classes?: mongoose.Types.ObjectId[] }[]>();

  const schoolTeacherIds = teachers.map((t) => String(t._id));
  // A class never spans schools, so the class overlap already implies the
  // school; requiring both means a stale class reference cannot reach across one.
  const sharesClassTeacherIds = teachers
    .filter((t) => (t.classes ?? []).some((c) => classIds.some((s) => s.equals(c))))
    .map((t) => String(t._id));

  return {
    sharedWithStudents: true,
    $or: [
      { sharedClassIds: { $in: classIds }, userId: { $in: schoolTeacherIds } },
      { sharedClassIds: { $exists: false }, userId: { $in: sharesClassTeacherIds } },
    ],
  };
}

/**
 * Which saved tools the caller may read:
 *  - teacher → their own, shared or not
 *  - student → see studentScope()
 *  - admin   → every shared one (admins are global and hold no class, so the
 *              student rule would otherwise show them nothing)
 */
async function readScope(
  role: "admin" | "teacher" | "student",
  userId: string,
): Promise<Record<string, unknown>> {
  if (role === "teacher") return { userId };
  if (role === "admin") return { sharedWithStudents: true };
  return studentScope(userId);
}

export async function GET(req: Request) {
  try {
    const denied = await requireTopicApi("math", "ai-diagram");
    if (denied) return denied;

    // Role and id come from getSubjectAccess rather than the cookie: it reads
    // the database (and is already resolved for the gate above, so this is
    // free), which means a role change takes effect immediately instead of
    // when the 7-day session expires.
    const access = await getSubjectAccess();
    if (!access.ok) {
      return new Response(JSON.stringify({ error: access.message }), {
        status: access.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    await connectDB();

    const { searchParams } = new URL(req.url);
    const toolKey = searchParams.get("toolKey")?.trim();
    const includeChatMessages = access.role === "teacher";
    const scope = await readScope(access.role, access.userId);

    if (toolKey) {
      const doc = await HtmlContent.findOne({ ...scope, toolKey })
        .select({ toolKey: 1, title: 1, html: 1, chatMessages: 1, sharedWithStudents: 1, updatedAt: 1 })
        .lean();

      if (!doc) {
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }

      return Response.json({
        item: {
          toolKey: String(doc.toolKey),
          title: String(doc.title),
          html: String(doc.html),
          chatMessages: includeChatMessages && Array.isArray(doc.chatMessages) ? doc.chatMessages : [],
          sharedWithStudents: !!doc.sharedWithStudents,
          updatedAt: doc.updatedAt,
        },
      });
    }

    const docs = await HtmlContent.find(scope)
      .sort({ updatedAt: -1 })
      .select({ toolKey: 1, title: 1, html: 1, chatMessages: 1, sharedWithStudents: 1, updatedAt: 1 })
      .lean();

    return Response.json({
      items: docs.map((doc) => ({
        toolKey: String(doc.toolKey),
        title: String(doc.title),
        html: String(doc.html),
        chatMessages: includeChatMessages && Array.isArray(doc.chatMessages) ? doc.chatMessages : [],
        sharedWithStudents: !!doc.sharedWithStudents,
        updatedAt: doc.updatedAt,
      })),
    });
  } catch (error) {
    console.error("[html-content] Error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const denied = await requireTopicApi("math", "ai-diagram");
    if (denied) return denied;

    const session = await getSession();
    if (!session) {
      return new Response(JSON.stringify({ error: "未登錄" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (session.role !== "teacher") {
      return new Response(JSON.stringify({ error: "僅教師可分享工具" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { toolKey, sharedWithStudents, classIds } = (await req.json()) as {
      toolKey?: string;
      sharedWithStudents?: boolean;
      classIds?: unknown;
    };

    if (!toolKey || typeof sharedWithStudents !== "boolean") {
      return new Response(JSON.stringify({ error: "toolKey and sharedWithStudents are required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    await connectDB();

    // Turning sharing off keeps the saved classes, so sharing again starts from
    // the last choice. Turning it on needs at least one class at the teacher's
    // school in the current year.
    const update: Record<string, unknown> = { sharedWithStudents };
    if (sharedWithStudents) {
      if (!Array.isArray(classIds)) {
        return new Response(JSON.stringify({ error: "請選擇要分享的班別" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      const { classes } = await shareableClasses(session.userId);
      const chosen = pickShareableClassIds(classIds, classes);
      if (chosen.length === 0) {
        return new Response(JSON.stringify({ error: "請選擇最少一個本校班別" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      update.sharedClassIds = chosen;
    }

    const doc = await HtmlContent.findOneAndUpdate(
      { userId: session.userId, toolKey: toolKey.trim() },
      { $set: update },
      { returnDocument: "after" }
    );

    if (!doc) {
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    return Response.json({
      toolKey: doc.toolKey,
      sharedWithStudents: !!doc.sharedWithStudents,
      sharedClassIds: doc.sharedClassIds ? doc.sharedClassIds.map(String) : null,
      updatedAt: doc.updatedAt,
    });
  } catch (error) {
    console.error("[html-content] Error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}

/**
 * DELETE /api/html-content?toolKey=...
 *
 * Scoped to `{ userId, toolKey }` exactly like PATCH, so a saved tool can only
 * be removed by the teacher who saved it. Students never own one — they reach
 * shared tools through the class scope in `readScope()` — hence the same
 * teacher-only guard rather than a per-record ownership message.
 *
 * Deleting a shared tool also withdraws it from students, because GET's scope
 * filter simply stops matching. A student holding the record open still has the
 * HTML their browser already received; the next load returns 404.
 */
export async function DELETE(req: Request) {
  try {
    const denied = await requireTopicApi("math", "ai-diagram");
    if (denied) return denied;

    const session = await getSession();
    if (!session) {
      return new Response(JSON.stringify({ error: "未登錄" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (session.role !== "teacher") {
      return new Response(JSON.stringify({ error: "僅教師可刪除工具" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    const toolKey = new URL(req.url).searchParams.get("toolKey")?.trim();
    if (!toolKey) {
      return new Response(JSON.stringify({ error: "toolKey is required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    await connectDB();

    const doc = await HtmlContent.findOneAndDelete({ userId: session.userId, toolKey });

    if (!doc) {
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    return Response.json({ toolKey: doc.toolKey, deleted: true });
  } catch (error) {
    console.error("[html-content] Error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
