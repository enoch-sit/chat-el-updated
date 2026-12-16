/**
 * In-memory TokenRepo for tests (lib/access-tokens/service.ts). It enforces
 * the same constraints as the MongoDB indexes on models/AccessToken.ts: a
 * unique tokenHash and at most one origin "default" row per user. Every method
 * is async, so concurrent service calls interleave like real queries.
 */
import type { TokenRecord, TokenStore } from "../../lib/mcp/tokens";
import {
  tokenStatus,
  type AdminListQuery,
  type InsertResult,
  type NewTokenRow,
  type TokenRepo,
  type TokenRow,
  type UserRef,
} from "../../lib/access-tokens/service";

export type MemoryUser = UserRef & { edcityLoginId?: string };

export interface MemoryTokenRepo extends TokenRepo {
  /** verifyToken store over the same rows (lastUsedAt written by touch). */
  tokenStore(): TokenStore;
  /** Copies of every stored row, in insertion order. */
  rows(): TokenRow[];
  /** Copies of the users, including their current accessTokenLimit. */
  users(): MemoryUser[];
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const copyRow = (row: TokenRow): TokenRow => ({ ...row, scopes: [...row.scopes] });

function newestFirst(a: TokenRow, b: TokenRow): number {
  const byDate = (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);
  if (byDate !== 0) return byDate;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

export function createMemoryTokenRepo(seedUsers: MemoryUser[]): MemoryTokenRepo {
  const users = new Map(seedUsers.map((user) => [user.id, { ...user }]));
  const rows: TokenRow[] = [];
  let counter = 0;

  const toRef = (user: MemoryUser): UserRef => ({
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    schoolName: user.schoolName,
    accessTokenLimit: user.accessTokenLimit ?? null,
  });
  const find = (id: string, ownerId?: string) =>
    rows.find((row) => row.id === id && (ownerId === undefined || row.userId === ownerId));

  return {
    async getUser(id) {
      await tick();
      const user = users.get(id);
      return user ? toRef(user) : null;
    },
    async getUsers(ids) {
      await tick();
      const map = new Map<string, UserRef>();
      for (const id of ids) {
        const user = users.get(id);
        if (user) map.set(id, toRef(user));
      }
      return map;
    },
    async countActive(userId, now) {
      await tick();
      return rows.filter((row) => row.userId === userId && tokenStatus(row, now) === "active").length;
    },
    async listByUser(userId) {
      await tick();
      return rows.filter((row) => row.userId === userId).sort(newestFirst).map(copyRow);
    },
    async findDefault(userId) {
      await tick();
      const row = rows.find((r) => r.userId === userId && r.origin === "default");
      return row ? copyRow(row) : null;
    },
    async insert(input: NewTokenRow): Promise<InsertResult> {
      await tick();
      if (rows.some((row) => row.tokenHash === input.tokenHash)) return { ok: false, conflict: "hash" };
      if (input.origin === "default" && rows.some((row) => row.userId === input.userId && row.origin === "default")) {
        return { ok: false, conflict: "default" };
      }
      counter += 1;
      const row: TokenRow = {
        ...input,
        scopes: [...input.scopes],
        id: counter.toString(16).padStart(24, "0"),
        createdAt: new Date(),
        lastUsedAt: null,
        revokedAt: null,
        revokedBy: null,
      };
      rows.push(row);
      return { ok: true, row: copyRow(row) };
    },
    async revoke(id, by, now, ownerId) {
      await tick();
      const row = find(id, ownerId);
      if (!row) return null;
      if (!row.revokedAt) {
        row.revokedAt = now;
        row.revokedBy = by;
      }
      return copyRow(row);
    },
    async findById(id, ownerId) {
      await tick();
      const row = find(id, ownerId);
      return row ? copyRow(row) : null;
    },
    async search(q: AdminListQuery, now) {
      await tick();
      const needle = q.q?.toLowerCase();
      const matched = rows.filter((row) => {
        if (q.userId && row.userId !== q.userId) return false;
        if (q.status !== "all" && tokenStatus(row, now) !== q.status) return false;
        if (q.origin && (row.origin ?? "user") !== q.origin) return false;
        if (q.role || needle) {
          const owner = users.get(row.userId);
          if (!owner) return false;
          if (q.role && owner.role !== q.role) return false;
          if (
            needle &&
            ![owner.username, owner.displayName, owner.edcityLoginId ?? ""].some((field) =>
              field.toLowerCase().includes(needle),
            )
          ) {
            return false;
          }
        }
        return true;
      });
      matched.sort(newestFirst);
      const start = (q.page - 1) * q.pageSize;
      return { total: matched.length, rows: matched.slice(start, start + q.pageSize).map(copyRow) };
    },
    async setLimit(userId, limit) {
      await tick();
      const user = users.get(userId);
      if (!user) return false;
      user.accessTokenLimit = limit;
      return true;
    },
    async countsByUser(userIds, now) {
      await tick();
      const map = new Map<string, { active: number; total: number }>();
      for (const id of userIds) {
        const own = rows.filter((row) => row.userId === id);
        if (own.length === 0) continue;
        map.set(id, { active: own.filter((row) => tokenStatus(row, now) === "active").length, total: own.length });
      }
      return map;
    },
    tokenStore(): TokenStore {
      return {
        async findByHash(hash): Promise<TokenRecord | null> {
          const row = rows.find((r) => r.tokenHash === hash);
          if (!row) return null;
          return {
            id: row.id,
            userId: row.userId,
            scopes: [...row.scopes],
            expiresAt: row.expiresAt,
            revokedAt: row.revokedAt,
            lastUsedAt: row.lastUsedAt,
          };
        },
        async touch(id, now) {
          const row = rows.find((r) => r.id === id);
          if (row) row.lastUsedAt = now;
        },
      };
    },
    rows: () => rows.map(copyRow),
    users: () => [...users.values()].map((user) => ({ ...user })),
  };
}
