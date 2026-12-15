import { connectDB } from "@/lib/mongodb";
import { getSubjectAccess } from "@/lib/subject-access";
import { AccessToken } from "@/models/AccessToken";

/**
 * DELETE /api/access-tokens/[id] — revoke a personal access token. The owner
 * may revoke their own; an admin may revoke anyone's (incident response). The
 * row is kept for audit, and revoking twice keeps the first revokedAt.
 */

export const runtime = "nodejs";

const OBJECT_ID = /^[0-9a-f]{24}$/i;

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const access = await getSubjectAccess();
    if (!access.ok) return jsonError(access.message, access.status);
    if (access.role !== "admin" && access.role !== "teacher") {
      return jsonError("僅教師及管理員可管理 MCP 權杖", 403);
    }

    const { id } = await params;
    if (!OBJECT_ID.test(id)) return jsonError("權杖 id 無效", 400);

    const filter: Record<string, unknown> = { _id: id };
    if (access.role !== "admin") filter.userId = access.userId;

    await connectDB();

    const revoked = await AccessToken.findOneAndUpdate(
      { ...filter, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { returnDocument: "after" },
    )
      .select({ revokedAt: 1 })
      .lean<{ revokedAt: Date | null } | null>();

    const doc =
      revoked ??
      (await AccessToken.findOne(filter).select({ revokedAt: 1 }).lean<{ revokedAt: Date | null } | null>());
    if (!doc) return jsonError("找不到權杖", 404);

    return Response.json({ id, revokedAt: doc.revokedAt ? new Date(doc.revokedAt).toISOString() : null });
  } catch (err) {
    console.error("[access-tokens]", err);
    return jsonError("伺服器錯誤", 500);
  }
}
