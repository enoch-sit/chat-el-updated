import "server-only";
import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { duplicateKeyFields, isDuplicateKeyError } from "@/lib/duplicate-key";
import type { TokenOrigin } from "@/lib/mcp/tokens";
import { AccessToken } from "@/models/AccessToken";
import { School } from "@/models/School";
import { User, type UserRole } from "@/models/User";
import type { AdminListQuery, InsertResult, NewTokenRow, TokenRepo, TokenRow, UserRef } from "./service";

/**
 * MongoDB implementation of the access-token repository. The rules live in
 * lib/access-tokens/service.ts; this file only maps them onto queries.
 *
 * Reads never select tokenHash (rows carry ""), so a hash only leaves the
 * database through findByHash in lib/mcp/server-backend.ts. Nothing here logs.
 */

const OBJECT_ID = /^[0-9a-f]{24}$/i;
/** Owner lookups for the admin search stop here; the contract says "narrow the search". */
const SEARCH_USER_CAP = 1000;
const NEWEST_FIRST = { createdAt: -1, _id: -1 } as const;
const NO_HASH = { tokenHash: 0 } as const;

type Id = mongoose.Types.ObjectId;

type TokenLean = {
  _id: Id;
  userId: Id;
  name: string;
  tokenHash?: string;
  displayPrefix: string;
  scopes?: string[];
  origin?: TokenOrigin | null;
  createdBy?: Id | null;
  revokedBy?: Id | null;
  createdAt?: Date;
  expiresAt: Date;
  lastUsedAt?: Date | null;
  revokedAt?: Date | null;
};

type UserLean = {
  _id: Id;
  username: string;
  displayName: string;
  role: UserRole;
  school?: Id | null;
  accessTokenLimit?: number | null;
};

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const idOrNull = (value: Id | null | undefined) => (value ? String(value) : null);

function toRow(doc: TokenLean): TokenRow {
  return {
    id: String(doc._id),
    userId: String(doc.userId),
    name: doc.name,
    tokenHash: doc.tokenHash ?? "",
    displayPrefix: doc.displayPrefix,
    scopes: doc.scopes ?? [],
    origin: doc.origin ?? null,
    createdBy: idOrNull(doc.createdBy),
    revokedBy: idOrNull(doc.revokedBy),
    createdAt: doc.createdAt ? new Date(doc.createdAt) : null,
    expiresAt: new Date(doc.expiresAt),
    lastUsedAt: doc.lastUsedAt ? new Date(doc.lastUsedAt) : null,
    revokedAt: doc.revokedAt ? new Date(doc.revokedAt) : null,
  };
}

async function loadUsers(ids: string[]): Promise<Map<string, UserRef>> {
  const valid = [...new Set(ids.filter((id) => OBJECT_ID.test(id)))];
  const map = new Map<string, UserRef>();
  if (valid.length === 0) return map;
  await connectDB();
  const users = await User.find({ _id: { $in: valid } })
    .select({ username: 1, displayName: 1, role: 1, school: 1, accessTokenLimit: 1 })
    .lean<UserLean[]>();
  const schoolIds = [...new Set(users.map((u) => idOrNull(u.school)).filter((id): id is string => id !== null))];
  const schools =
    schoolIds.length > 0
      ? await School.find({ _id: { $in: schoolIds } }).select({ name: 1 }).lean<{ _id: Id; name: string }[]>()
      : [];
  const schoolNames = new Map(schools.map((s) => [String(s._id), s.name]));
  for (const user of users) {
    const schoolId = idOrNull(user.school);
    map.set(String(user._id), {
      id: String(user._id),
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      schoolName: schoolId ? (schoolNames.get(schoolId) ?? null) : null,
      accessTokenLimit: typeof user.accessTokenLimit === "number" ? user.accessTokenLimit : null,
    });
  }
  return map;
}

export const mongoTokenRepo: TokenRepo = {
  async getUser(id) {
    return (await loadUsers([id])).get(id) ?? null;
  },

  getUsers: loadUsers,

  async countActive(userId, now) {
    await connectDB();
    return AccessToken.countDocuments({ userId, revokedAt: null, expiresAt: { $gt: now } });
  },

  async listByUser(userId) {
    await connectDB();
    const docs = await AccessToken.find({ userId }).sort(NEWEST_FIRST).select(NO_HASH).lean<TokenLean[]>();
    return docs.map(toRow);
  },

  async findDefault(userId) {
    await connectDB();
    const doc = await AccessToken.findOne({ userId, origin: "default" }).select(NO_HASH).lean<TokenLean | null>();
    return doc ? toRow(doc) : null;
  },

  async insert(row: NewTokenRow): Promise<InsertResult> {
    await connectDB();
    try {
      const doc = await AccessToken.create({
        userId: row.userId,
        name: row.name,
        tokenHash: row.tokenHash,
        displayPrefix: row.displayPrefix,
        scopes: row.scopes,
        origin: row.origin ?? "user",
        createdBy: row.createdBy,
        expiresAt: row.expiresAt,
      });
      const saved = toRow(doc.toObject() as unknown as TokenLean);
      return { ok: true, row: { ...saved, tokenHash: "" } };
    } catch (err) {
      // The driver's error carries the duplicate key's value (a hash), so it
      // is mapped here and never rethrown or logged.
      if (!isDuplicateKeyError(err)) throw err;
      return { ok: false, conflict: duplicateKeyFields(err).includes("tokenHash") ? "hash" : "default" };
    }
  },

  async revoke(id, by, now, ownerId) {
    await connectDB();
    const filter = { _id: id, ...(ownerId ? { userId: ownerId } : {}) };
    const updated = await AccessToken.findOneAndUpdate(
      { ...filter, revokedAt: null },
      { $set: { revokedAt: now, revokedBy: by } },
      { returnDocument: "after" },
    )
      .select(NO_HASH)
      .lean<TokenLean | null>();
    const doc = updated ?? (await AccessToken.findOne(filter).select(NO_HASH).lean<TokenLean | null>());
    return doc ? toRow(doc) : null;
  },

  async findById(id, ownerId) {
    await connectDB();
    const doc = await AccessToken.findOne({ _id: id, ...(ownerId ? { userId: ownerId } : {}) })
      .select(NO_HASH)
      .lean<TokenLean | null>();
    return doc ? toRow(doc) : null;
  },

  async search(q: AdminListQuery, now) {
    await connectDB();
    const filter: Record<string, unknown> = {};

    let userIds: string[] | null = q.userId ? [q.userId] : null;
    if (q.role || q.q) {
      const userFilter: Record<string, unknown> = {};
      if (q.role) userFilter.role = q.role;
      if (q.q) {
        const rx = new RegExp(escapeRegex(q.q), "i");
        userFilter.$or = [{ username: rx }, { displayName: rx }, { edcityLoginId: rx }];
      }
      const matched = await User.find(userFilter).select({ _id: 1 }).limit(SEARCH_USER_CAP).lean<{ _id: Id }[]>();
      const ids = matched.map((u) => String(u._id));
      userIds = userIds ? userIds.filter((id) => ids.includes(id)) : ids;
    }
    if (userIds) filter.userId = { $in: userIds };

    if (q.status === "active") Object.assign(filter, { revokedAt: null, expiresAt: { $gt: now } });
    else if (q.status === "expired") Object.assign(filter, { revokedAt: null, expiresAt: { $lte: now } });
    else if (q.status === "revoked") filter.revokedAt = { $ne: null };

    // Rows written before origins existed have no field and count as "user".
    if (q.origin === "user") filter.origin = { $in: ["user", null] };
    else if (q.origin) filter.origin = q.origin;

    const [total, docs] = await Promise.all([
      AccessToken.countDocuments(filter),
      AccessToken.find(filter)
        .sort(NEWEST_FIRST)
        .skip((q.page - 1) * q.pageSize)
        .limit(q.pageSize)
        .select(NO_HASH)
        .lean<TokenLean[]>(),
    ]);
    return { total, rows: docs.map(toRow) };
  },

  async setLimit(userId, limit) {
    await connectDB();
    const result = await User.updateOne({ _id: userId }, { $set: { accessTokenLimit: limit } });
    return result.matchedCount > 0;
  },

  async countsByUser(userIds, now) {
    const valid = [...new Set(userIds.filter((id) => OBJECT_ID.test(id)))];
    const map = new Map<string, { active: number; total: number }>();
    if (valid.length === 0) return map;
    await connectDB();
    const groups = await AccessToken.aggregate<{ _id: Id; total: number; active: number }>([
      { $match: { userId: { $in: valid.map((id) => new mongoose.Types.ObjectId(id)) } } },
      {
        $group: {
          _id: "$userId",
          total: { $sum: 1 },
          active: {
            $sum: {
              $cond: [{ $and: [{ $eq: [{ $ifNull: ["$revokedAt", null] }, null] }, { $gt: ["$expiresAt", now] }] }, 1, 0],
            },
          },
        },
      },
    ]);
    for (const group of groups) map.set(String(group._id), { active: group.active, total: group.total });
    return map;
  },
};
