import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/admin-auth";
import { adminDataScope } from "@/lib/teacher-data-access";
import { findExportView, prepareStudentDataExport } from "@/lib/student-data-export";

/**
 * GET /api/admin/student-data/export?view=<key>[&schoolId=][&classId=][&topic=][&studentId=]
 *
 * CSV of one student-data view (keys from STUDENT_DATA_CATALOG), across every
 * school unless narrowed by the same filters the 學生數據 page sends. The body
 * is streamed, so large exports start downloading straight away.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ error: "需要管理員權限" }, { status: 403 });
  }

  try {
    await connectDB();
    const { searchParams } = req.nextUrl;
    const view = findExportView(searchParams.get("view"));
    if (!view) {
      return NextResponse.json({ error: "不支援的匯出類型" }, { status: 400 });
    }

    const topic = searchParams.get("topic")?.trim() || undefined;
    const studentId = searchParams.get("studentId")?.trim() || undefined;
    const prepared = await prepareStudentDataExport(view, adminDataScope(req), {
      topic,
      studentId,
    });
    if (!prepared.ok) {
      return NextResponse.json({ error: prepared.message }, { status: prepared.status });
    }

    // Student records leave the system here, so keep a trail of who took what.
    console.info("[admin/student-data/export]", {
      admin: admin.username,
      view: view.key,
      schoolId: searchParams.get("schoolId") || null,
      classId: searchParams.get("classId") || null,
      topic: topic ?? null,
      studentId: studentId ?? null,
      students: prepared.studentCount,
    });

    const encoder = new TextEncoder();
    const chunks = prepared.chunks;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await chunks.next();
          if (done) controller.close();
          else controller.enqueue(encoder.encode(value));
        } catch (err) {
          console.error("[admin/student-data/export:stream]", err);
          controller.error(err);
        }
      },
      async cancel() {
        await chunks.return(undefined);
      },
    });

    const stamp = new Date().toISOString().slice(0, 10);
    const scopeTag = studentId ? "-student" : "";
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="student-data-${view.key}${scopeTag}-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[admin/student-data/export:GET]", err);
    return NextResponse.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
