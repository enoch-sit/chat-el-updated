import type mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { getSubjectAccess } from "@/lib/subject-access";
import { isDuplicateKeyError } from "@/lib/duplicate-key";
import {
  DEFAULT_EXPIRY_DAYS,
  MAX_ACTIVE_TOKENS,
  MCP_SCOPE,
  TOKEN_EXPIRY_DAYS,
  generateToken,
} from "@/lib/mcp/tokens";
import { AccessToken } from "@/models/AccessToken";

/**
 * Personal access tokens for the remote MCP endpoint, managed by their owner
 * over the cookie session. A token itself never authenticates this API (only
 * /api/mcp accepts it), so a leaked token cannot mint more. The plaintext token
 * appears only in the POST 201 body; tokenHash is never returned.
 *
 *   GET  /api/access-tokens[?userId=<id>]   list (userId: admins only)
 *   POST /api/access-tokens                 { name, expiresInDays? } -> { token, item }
 */

export const runtime = "nodejs";

const DAY_MS = 24 * 60 * 60 * 1000;
const OBJECT_ID = /^[0-9a-f]{24}$/i;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

type TokenLean = {
  _id: mongoose.Types.ObjectId;
  name: string;
  displayPrefix: string;
  scopes?: string[];
  createdAt?: Date;
  expiresAt: Date;
  lastUsedAt?: Date | null;
  revokedAt?: Date | null;
};

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

/** Admins and teachers only, per the database (not the cookie). */
async function tokenManager(): Promise<
  { ok: true; userId: string; isAdmin: boolean } | { ok: false; response: Response }
> {
  const access = await getSubjectAccess();
  if (!access.ok) return { ok: false, response: jsonError(access.message, access.status) };
  if (access.role !== "admin" && access.role !== "teacher") {
    return { ok: false, response: jsonError("僅教師及管理員可管理 MCP 權杖", 403) };
  }
  return { ok: true, userId: access.userId, isAdmin: access.role === "admin" };
}

function serializeToken(doc: TokenLean, now: Date) {
  const status = doc.revokedAt
    ? "revoked"
    : new Date(doc.expiresAt).getTime() <= now.getTime()
      ? "expired"
      : "active";
  return {
    id: String(doc._id),
    name: doc.name,
    displayPrefix: doc.displayPrefix,
    scopes: doc.scopes ?? [],
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
    expiresAt: new Date(doc.expiresAt).toISOString(),
    lastUsedAt: doc.lastUsedAt ? new Date(doc.lastUsedAt).toISOString() : null,
    revokedAt: doc.revokedAt ? new Date(doc.revokedAt).toISOString() : null,
    status,
  };
}

const LIST_FIELDS = {
  name: 1,
  displayPrefix: 1,
  scopes: 1,
  createdAt: 1,
  expiresAt: 1,
  lastUsedAt: 1,
  revokedAt: 1,
} as const;

export async function GET(req: Request) {
  try {
    const manager = await tokenManager();
    if (!manager.ok) return manager.response;

    let userId = manager.userId;
    const requested = new URL(req.url).searchParams.get("userId");
    if (requested !== null) {
      if (!manager.isAdmin) return jsonError("僅管理員可查看其他用戶的權杖", 403);
      if (!OBJECT_ID.test(requested)) return jsonError("userId 無效", 400);
      userId = requested;
    }

    await connectDB();

    const docs = await AccessToken.find({ userId })
      .sort({ createdAt: -1 })
      .select(LIST_FIELDS)
      .lean<TokenLean[]>();

    const now = new Date();
    return Response.json({ items: docs.map((doc) => serializeToken(doc, now)) });
  } catch (err) {
    console.error("[access-tokens]", err);
    return jsonError("伺服器錯誤", 500);
  }
}

export async function POST(req: Request) {
  try {
    const manager = await tokenManager();
    if (!manager.ok) return manager.response;

    if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
      return jsonError("Content-Type 必須為 application/json", 415);
    }

    const body: unknown = await req.json().catch(() => null);
    const fields = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};

    const name = typeof fields.name === "string" ? fields.name.trim() : "";
    if (name.length < 1 || name.length > 60 || CONTROL_CHARS.test(name)) {
      return jsonError("名稱需為 1–60 字", 400);
    }

    const expiresInDays = fields.expiresInDays === undefined ? DEFAULT_EXPIRY_DAYS : fields.expiresInDays;
    if (!(TOKEN_EXPIRY_DAYS as readonly unknown[]).includes(expiresInDays)) {
      return jsonError(`有效期需為 ${TOKEN_EXPIRY_DAYS.join("、")} 日之一`, 400);
    }

    await connectDB();

    const now = new Date();
    const active = await AccessToken.countDocuments({
      userId: manager.userId,
      revokedAt: null,
      expiresAt: { $gt: now },
    });
    if (active >= MAX_ACTIVE_TOKENS) {
      return jsonError(`已達 ${MAX_ACTIVE_TOKENS} 個有效權杖上限，請先撤銷舊的`, 409);
    }

    const expiresAt = new Date(now.getTime() + (expiresInDays as number) * DAY_MS);

    // A hash collision is practically impossible; regenerate once, then give up.
    for (let attempt = 0; attempt < 2; attempt++) {
      const { token, tokenHash, displayPrefix } = generateToken();
      try {
        const doc = await AccessToken.create({
          userId: manager.userId,
          name,
          tokenHash,
          displayPrefix,
          scopes: [MCP_SCOPE],
          expiresAt,
        });
        const item = serializeToken(
          {
            _id: doc._id as mongoose.Types.ObjectId,
            name: doc.name,
            displayPrefix: doc.displayPrefix,
            scopes: [...doc.scopes],
            createdAt: doc.createdAt,
            expiresAt: doc.expiresAt,
            lastUsedAt: doc.lastUsedAt,
            revokedAt: doc.revokedAt,
          },
          now,
        );
        return Response.json(
          { token, item },
          { status: 201, headers: { "Cache-Control": "no-store" } },
        );
      } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
      }
    }
    console.error("[access-tokens] token hash collided twice");
    return jsonError("伺服器錯誤", 500);
  } catch (err) {
    console.error("[access-tokens]", err);
    return jsonError("伺服器錯誤", 500);
  }
}
