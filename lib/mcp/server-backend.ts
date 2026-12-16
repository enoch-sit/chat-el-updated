import "server-only";
import type mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { loadSubjectAccessForUser } from "@/lib/subject-access";
import { diagramWriteDenial, saveHtmlContent } from "@/lib/html-content-server";
import { createFileMaterial } from "@/lib/learning-materials-server";
import { AccessToken } from "@/models/AccessToken";
import { ToolError } from "./protocol";
import { verifyToken, type TokenRecord, type TokenStore } from "./tokens";
import type { AuthResult, McpPrincipal } from "./http";
import type { McpToolContext } from "./tools/html-upload";
import { serverHtmlAppsBackend } from "./server-html-apps";
import { toolsForRole } from "./tool-access";

/**
 * Real data layer for the remote MCP endpoint: the Mongo token store, request
 * authentication (admin, teacher and student tokens) and the in-process tool
 * backend, whose context carries the role's visible tool set. Wired only by
 * app/api/mcp/route.ts, which is the sole caller of authenticateMcpRequest, so
 * an access token authenticates /api/mcp and nothing else.
 *
 * Never log the token, the Authorization header or tool arguments here.
 */

const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

type AccessTokenLean = {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  scopes?: string[];
  expiresAt: Date;
  lastUsedAt?: Date | null;
  revokedAt?: Date | null;
};

export const mongoTokenStore: TokenStore = {
  async findByHash(hash: string): Promise<TokenRecord | null> {
    const doc = await AccessToken.findOne({ tokenHash: hash })
      .select({ userId: 1, scopes: 1, expiresAt: 1, lastUsedAt: 1, revokedAt: 1 })
      .lean<AccessTokenLean | null>();
    if (!doc) return null;
    return {
      id: String(doc._id),
      userId: String(doc.userId),
      scopes: doc.scopes ?? [],
      expiresAt: new Date(doc.expiresAt),
      revokedAt: doc.revokedAt ? new Date(doc.revokedAt) : null,
      lastUsedAt: doc.lastUsedAt ? new Date(doc.lastUsedAt) : null,
    };
  },
  async touch(id: string, now: Date): Promise<void> {
    // The guard keeps concurrent requests from all writing within the interval.
    await AccessToken.updateOne(
      {
        _id: id,
        $or: [{ lastUsedAt: null }, { lastUsedAt: { $lt: new Date(now.getTime() - TOUCH_INTERVAL_MS) } }],
      },
      { $set: { lastUsedAt: now } },
    );
  },
};

/** Authenticate a bearer token and its owner, reading both from the database. */
export async function authenticateMcpRequest(bearer: string | null): Promise<AuthResult> {
  await connectDB();

  const result = await verifyToken(mongoTokenStore, bearer, new Date(), (err) =>
    console.warn("[mcp] lastUsedAt update failed", err),
  );
  if (!result.ok) {
    console.warn(`[mcp] auth rejected reason=${result.reason}${result.record ? ` token=${result.record.id}` : ""}`);
    return {
      ok: false,
      status: 401,
      message: result.reason === "missing" ? "Missing bearer token" : "Invalid, expired or revoked token",
    };
  }

  const { record } = result;
  const access = await loadSubjectAccessForUser(record.userId);
  if (!access.ok) {
    console.warn(`[mcp] auth rejected reason=owner status=${access.status} token=${record.id}`);
    return { ok: false, status: access.status, message: access.message };
  }
  // Every role is accepted; the role (read from the database on every request)
  // picks the visible tool set, and each backend re-checks access itself.
  return { ok: true, principal: { userId: access.userId, tokenId: record.id, role: access.role } };
}

/**
 * Tool backend acting as the token's owner. Access is re-read on every call so
 * each tool owns its check, as each web route does.
 */
export function serverToolContext(principal: McpPrincipal): McpToolContext {
  return {
    htmlUpload: {
      async saveDiagram({ title, html, toolKey }) {
        const access = await loadSubjectAccessForUser(principal.userId);
        const denial = diagramWriteDenial(access);
        if (denial || !access.ok) {
          throw new ToolError(denial?.message ?? "帳戶不存在，請重新登入", denial?.status ?? 401);
        }
        const saved = await saveHtmlContent(access.userId, { title, html, toolKey });
        return {
          toolKey: saved.toolKey,
          title: saved.title,
          sharedWithStudents: saved.sharedWithStudents,
          updatedAt: new Date(saved.updatedAt).toISOString(),
        };
      },

      async addMaterial({ title, subject, audience, description, filename, bytes }) {
        const access = await loadSubjectAccessForUser(principal.userId);
        if (!access.ok) throw new ToolError(access.message, access.status);
        if (access.role !== "admin") throw new ToolError("需要管理員權限", 403);

        const result = await createFileMaterial({
          buffer: Buffer.from(bytes),
          filename,
          contentType: "text/html",
          subject,
          title,
          description,
          audience,
          uploadedBy: principal.userId,
        });
        if (!result.ok) throw new ToolError(result.error, result.status);
        return { ...result.material };
      },
    },
    htmlApps: serverHtmlAppsBackend(principal.userId),
    role: principal.role,
    allowedTools: async () => toolsForRole(principal.role),
  };
}
