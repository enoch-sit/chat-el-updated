import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/admin-auth";
import { LearningMaterial } from "@/models/LearningMaterial";
import { ALL_SUBJECTS, type Subject } from "@/models/User";
import { parseLinkUrl, serializeMaterial } from "@/lib/learning-materials";
import { createFileMaterial, materialFieldError } from "@/lib/learning-materials-server";

export const runtime = "nodejs";

// GET /api/admin/learning-materials?subject=english — list pool resources.
export async function GET(req: NextRequest) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "需要管理員權限" }, { status: 403 });
  }

  await connectDB();

  const filter: Record<string, unknown> = {};
  const subject = req.nextUrl.searchParams.get("subject");
  if (subject && ALL_SUBJECTS.includes(subject as Subject)) {
    filter.subject = subject;
  }

  const docs = await LearningMaterial.find(filter).sort({ createdAt: -1 }).lean();
  return NextResponse.json(docs.map(serializeMaterial));
}

/**
 * POST /api/admin/learning-materials — add a resource to the pool.
 *
 * Two transports, because the two kinds carry different things: a file has to be
 * multipart/form-data, while a link is just metadata and is posted as JSON like
 * the rest of the admin API. The content type picks the branch rather than a
 * `kind` field, so a JSON body can never be read as if it held a file.
 */
export async function POST(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "需要管理員權限" }, { status: 403 });
  }

  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    return createLink(req, session.userId);
  }
  return createFile(req, session.userId);
}

/** Body: { subject, title, description?, audience?, url, openInNewWindow? } */
async function createLink(req: NextRequest, userId: string) {
  try {
    const body = await req.json();
    const subject = (body.subject ?? "").toString().trim();
    const title = (body.title ?? "").toString().trim();
    const description = (body.description ?? "").toString().trim();
    const audience = (body.audience ?? "both").toString().trim();

    const invalid = materialFieldError(subject, title, audience);
    if (invalid) {
      return NextResponse.json({ error: invalid }, { status: 400 });
    }

    const link = parseLinkUrl((body.url ?? "").toString());
    if (!link.ok) {
      return NextResponse.json({ error: link.error }, { status: 400 });
    }

    await connectDB();

    const doc = await LearningMaterial.create({
      subject,
      title,
      description,
      audience,
      kind: "link",
      url: link.url,
      // Only an explicit `false` turns it off, so older clients keep the default.
      openInNewWindow: body.openInNewWindow !== false,
      // A link has no file half. Stored empty rather than left unset so the
      // serialized shape is the same for both kinds.
      filename: "",
      contentType: "",
      size: 0,
      uploadedBy: userId,
    });

    return NextResponse.json(serializeMaterial(doc.toObject()), { status: 201 });
  } catch (err) {
    console.error("[admin/learning-materials:POST link]", err);
    return NextResponse.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}

/** Multipart fields: file, subject, title, description, audience */
async function createFile(req: NextRequest, userId: string) {
  try {
    const form = await req.formData();

    const file = form.get("file");
    const subject = (form.get("subject") ?? "").toString().trim();
    const title = (form.get("title") ?? "").toString().trim();
    const description = (form.get("description") ?? "").toString().trim();
    const audience = (form.get("audience") ?? "both").toString().trim();

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "請選擇要上傳的檔案" }, { status: 400 });
    }

    // Size, field checks, GridFS write and rollback live in the shared service
    // (also used by the remote MCP tool upload_html_material).
    const result = await createFileMaterial({
      buffer: Buffer.from(await file.arrayBuffer()),
      filename: file.name,
      contentType: file.type || "application/octet-stream",
      subject,
      title,
      description,
      audience,
      uploadedBy: userId,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json(result.material, { status: 201 });
  } catch (err) {
    console.error("[admin/learning-materials:POST file]", err);
    return NextResponse.json({ error: "伺服器錯誤" }, { status: 500 });
  }
}
