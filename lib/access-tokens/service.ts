/**
 * Business rules for personal access tokens (the remote MCP credential), over
 * a repository interface so tsx tests can drive them with an in-memory repo
 * (scripts/lib/memory-token-repo.ts) and the route handlers stay thin
 * (lib/access-tokens/mongo-repo.ts + route-helpers.ts).
 *
 * Invariants owned here:
 *  - The plaintext token is produced only by issue() below and returned only
 *    in a create/claim 201 body. The repo receives the hash. Nothing here logs
 *    a token, a hash or a request body.
 *  - Admin operations require actor.role === "admin" (the database role, as
 *    resolved by the caller).
 *  - Non-admins see and revoke only their own tokens; another user's token id
 *    answers 404, so ids cannot be probed.
 *  - The active-token limit is the account override or the role default.
 *  - An account has at most one default token, ever (the repo enforces it with
 *    a unique index; a lost race re-reads and answers issued:false).
 *
 * Pure module: relative imports only, no mongoose / next / server-only.
 */
import {
  DEFAULT_EXPIRY_DAYS,
  DEFAULT_TOKEN_NAME,
  MAX_TOKEN_LIMIT,
  MCP_SCOPE,
  ROLE_TOKEN_LIMITS,
  TOKEN_EXPIRY_DAYS,
  TOKEN_ORIGINS,
  effectiveTokenLimit,
  generateToken,
  type TokenOrigin,
} from "../mcp/tokens";

export type Role = "admin" | "teacher" | "student";
export const ROLES: readonly Role[] = ["admin", "teacher", "student"];

export interface Actor {
  userId: string;
  role: Role;
}

export interface TokenRow {
  id: string;
  userId: string;
  name: string;
  tokenHash: string;
  displayPrefix: string;
  scopes: string[];
  /** Missing on rows written before origins existed; read as "user". */
  origin?: TokenOrigin | null;
  /** Null on old rows, which means the owner. */
  createdBy: string | null;
  revokedBy: string | null;
  createdAt: Date | null;
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export type NewTokenRow = Omit<TokenRow, "id" | "createdAt" | "lastUsedAt" | "revokedAt" | "revokedBy">;

export interface UserRef {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  schoolName: string | null;
  accessTokenLimit: number | null;
}

export type TokenStatus = "active" | "expired" | "revoked";

export interface AdminListQuery {
  userId?: string;
  role?: Role;
  status: TokenStatus | "all";
  origin?: TokenOrigin;
  q?: string;
  page: number;
  pageSize: number;
}

export type InsertResult = { ok: true; row: TokenRow } | { ok: false; conflict: "hash" | "default" };

export interface TokenRepo {
  getUser(id: string): Promise<UserRef | null>;
  getUsers(ids: string[]): Promise<Map<string, UserRef>>;
  /** Unrevoked tokens with expiresAt > now. */
  countActive(userId: string, now: Date): Promise<number>;
  /** Newest first (createdAt, then id, descending). */
  listByUser(userId: string): Promise<TokenRow[]>;
  findDefault(userId: string): Promise<TokenRow | null>;
  insert(row: NewTokenRow): Promise<InsertResult>;
  /**
   * Set revokedAt/revokedBy unless already revoked (the first values are kept)
   * and return the row; null when no token has this id (and owner, if given).
   */
  revoke(id: string, by: string, now: Date, ownerId?: string): Promise<TokenRow | null>;
  findById(id: string, ownerId?: string): Promise<TokenRow | null>;
  /** Filtered, sorted by createdAt then id descending, one page. */
  search(q: AdminListQuery, now: Date): Promise<{ total: number; rows: TokenRow[] }>;
  /** False when the user does not exist. */
  setLimit(userId: string, limit: number | null): Promise<boolean>;
  /**
   * Per-user token counts: total rows, and 'active' = unrevoked with
   * expiresAt > now. Users with no tokens may be absent from the map.
   */
  countsByUser(userIds: string[], now: Date): Promise<Map<string, { active: number; total: number }>>;
}

/** Most user ids GET /api/admin/access-tokens/counts accepts in one call. */
export const MAX_COUNT_IDS = 200;

export interface Result {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export interface ServiceOptions {
  now?: Date;
  log?: Pick<Console, "info" | "error">;
}

export type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "validation"
  | "not_found"
  | "limit"
  | "unsupported_media_type"
  | "internal";

export type Parsed<T> = { ok: true; value: T } | { ok: false; result: Result };

const NO_STORE = { "Cache-Control": "no-store" } as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const OBJECT_ID = /^[0-9a-f]{24}$/i;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const NAME_MAX = 60;
const Q_MAX = 100;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
const STATUSES: readonly (TokenStatus | "all")[] = ["active", "expired", "revoked", "all"];

// ── results ─────────────────────────────────────────────────────────────────

function ok(status: number, body: unknown): Result {
  return { status, body, headers: { ...NO_STORE } };
}

export function errorResult(status: number, code: ErrorCode, error: string, extra?: Record<string, unknown>): Result {
  return { status, body: { error, code, ...extra }, headers: { ...NO_STORE } };
}

const forbiddenAdmin = () => errorResult(403, "forbidden", "需要管理員權限");
const userNotFound = () => errorResult(404, "not_found", "找不到用戶");
const tokenNotFound = () => errorResult(404, "not_found", "找不到權杖");
const internal = () => errorResult(500, "internal", "伺服器錯誤");

function limitError(maxActive: number, active: number): Result {
  return errorResult(409, "limit", `已達 ${maxActive} 個有效權杖上限，請先撤銷舊的`, { maxActive, active });
}

// ── parsing (the API boundary) ──────────────────────────────────────────────

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCreateInput(body: unknown): Parsed<{ name: string; expiresInDays: number }> {
  if (!isObject(body)) return { ok: false, result: errorResult(400, "validation", "請求內容必須是 JSON 物件") };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > NAME_MAX || CONTROL_CHARS.test(name)) {
    return { ok: false, result: errorResult(400, "validation", "名稱需為 1–60 字") };
  }
  const days = body.expiresInDays === undefined ? DEFAULT_EXPIRY_DAYS : body.expiresInDays;
  if (typeof days !== "number" || !(TOKEN_EXPIRY_DAYS as readonly number[]).includes(days)) {
    return {
      ok: false,
      result: errorResult(400, "validation", `有效期需為 ${TOKEN_EXPIRY_DAYS.join("、")} 日之一`),
    };
  }
  return { ok: true, value: { name, expiresInDays: days } };
}

/** A 24-hex ObjectId string; `label` names it in the message (e.g. "權杖 id"). */
export function parseObjectId(id: unknown, label = "id"): Parsed<string> {
  if (typeof id !== "string" || !OBJECT_ID.test(id)) {
    return { ok: false, result: errorResult(400, "validation", `${label} 無效`) };
  }
  return { ok: true, value: id };
}

function positiveInt(raw: string | null, fallback: number): number {
  const n = Number(raw);
  return raw !== null && Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
}

/** Empty parameters count as absent; page/pageSize fall back to defaults like /api/admin/users. */
export function parseAdminListQuery(params: URLSearchParams): Parsed<AdminListQuery> {
  const get = (key: string) => {
    const value = params.get(key);
    return value === null || value.trim() === "" ? null : value.trim();
  };
  const bad = (message: string): Parsed<AdminListQuery> => ({
    ok: false,
    result: errorResult(400, "validation", message),
  });

  const query: AdminListQuery = { status: "all", page: 1, pageSize: DEFAULT_PAGE_SIZE };

  const userId = get("userId");
  if (userId !== null) {
    if (!OBJECT_ID.test(userId)) return bad("userId 無效");
    query.userId = userId;
  }
  const role = get("role");
  if (role !== null) {
    if (!(ROLES as readonly string[]).includes(role)) return bad("role 需為 admin、teacher 或 student");
    query.role = role as Role;
  }
  const status = get("status");
  if (status !== null) {
    if (!(STATUSES as readonly string[]).includes(status)) return bad("status 需為 active、expired、revoked 或 all");
    query.status = status as AdminListQuery["status"];
  }
  const origin = get("origin");
  if (origin !== null) {
    if (!(TOKEN_ORIGINS as readonly string[]).includes(origin)) return bad("origin 需為 user、default 或 admin");
    query.origin = origin as TokenOrigin;
  }
  const q = get("q");
  if (q !== null) {
    if (q.length > Q_MAX) return bad(`搜尋字串最多 ${Q_MAX} 字`);
    query.q = q;
  }
  query.page = positiveInt(params.get("page"), 1);
  query.pageSize = Math.min(positiveInt(params.get("pageSize"), DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
  return { ok: true, value: query };
}

/** `{ limit }` where limit is null (role default) or an integer 0–50. */
export function parseLimitInput(body: unknown): Parsed<number | null> {
  const message = `limit 需為 0–${MAX_TOKEN_LIMIT} 的整數或 null`;
  if (!isObject(body) || !("limit" in body)) {
    return { ok: false, result: errorResult(400, "validation", message) };
  }
  const limit = body.limit;
  if (limit === null) return { ok: true, value: null };
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 0 || limit > MAX_TOKEN_LIMIT) {
    return { ok: false, result: errorResult(400, "validation", message) };
  }
  return { ok: true, value: limit };
}

// ── serializers ─────────────────────────────────────────────────────────────

export interface UserSummary {
  id: string;
  displayName: string | null;
  role: Role | null;
}

export interface TokenItem {
  id: string;
  name: string;
  displayPrefix: string;
  scopes: string[];
  origin: TokenOrigin;
  isDefault: boolean;
  status: TokenStatus;
  createdAt: string | null;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdBy: UserSummary | null;
  revokedBy: UserSummary | null;
}

export interface OwnerSummary {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  schoolName: string | null;
}

export interface AdminTokenItem extends TokenItem {
  owner: OwnerSummary | null;
}

export interface LimitInfo {
  maxActive: number;
  active: number;
  roleDefault: number;
  override: number | null;
}

const iso = (date: Date | null | undefined) => (date ? new Date(date).toISOString() : null);

export function tokenStatus(row: Pick<TokenRow, "revokedAt" | "expiresAt">, now: Date): TokenStatus {
  if (row.revokedAt) return "revoked";
  return new Date(row.expiresAt).getTime() <= now.getTime() ? "expired" : "active";
}

/** A user reference; a deleted user keeps the id with null name and role. */
function summary(id: string | null, users: Map<string, UserRef>): UserSummary | null {
  if (!id) return null;
  const user = users.get(id);
  return { id, displayName: user?.displayName ?? null, role: user?.role ?? null };
}

export function toOwnerSummary(user: UserRef): OwnerSummary {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    schoolName: user.schoolName,
  };
}

export function toTokenItem(row: TokenRow, users: Map<string, UserRef>, now: Date): TokenItem {
  const origin: TokenOrigin = row.origin && (TOKEN_ORIGINS as readonly string[]).includes(row.origin) ? row.origin : "user";
  return {
    id: row.id,
    name: row.name,
    displayPrefix: row.displayPrefix,
    scopes: [...(row.scopes ?? [])],
    origin,
    isDefault: origin === "default",
    status: tokenStatus(row, now),
    createdAt: iso(row.createdAt),
    expiresAt: new Date(row.expiresAt).toISOString(),
    lastUsedAt: iso(row.lastUsedAt),
    revokedAt: iso(row.revokedAt),
    createdBy: summary(row.createdBy ?? null, users),
    revokedBy: summary(row.revokedBy ?? null, users),
  };
}

export function toAdminTokenItem(row: TokenRow, users: Map<string, UserRef>, now: Date): AdminTokenItem {
  const owner = users.get(row.userId);
  return { ...toTokenItem(row, users, now), owner: owner ? toOwnerSummary(owner) : null };
}

export function limitOf(user: Pick<UserRef, "role" | "accessTokenLimit">, active: number): LimitInfo {
  const override = typeof user.accessTokenLimit === "number" ? user.accessTokenLimit : null;
  return {
    maxActive: effectiveTokenLimit(user.role, override),
    active,
    roleDefault: ROLE_TOKEN_LIMITS[user.role],
    override,
  };
}

/** Every user a set of rows refers to (owners optional). */
function referencedUsers(rows: TokenRow[], withOwners: boolean): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (withOwners) ids.add(row.userId);
    if (row.createdBy) ids.add(row.createdBy);
    if (row.revokedBy) ids.add(row.revokedBy);
  }
  return [...ids];
}

// ── shared steps ────────────────────────────────────────────────────────────

function clock(opts?: ServiceOptions) {
  return { now: opts?.now ?? new Date(), log: opts?.log ?? console };
}

type Issued =
  | { kind: "ok"; token: string; row: TokenRow }
  | { kind: "limit"; maxActive: number; active: number }
  | { kind: "default" }
  | { kind: "collision" };

/**
 * Check the owner's limit and insert a new token, regenerating once on a hash
 * collision. The only place a plaintext token exists.
 */
async function issue(
  repo: TokenRepo,
  owner: UserRef,
  spec: { name: string; expiresInDays: number; origin: TokenOrigin; createdBy: string },
  now: Date,
  log: Pick<Console, "error">,
): Promise<Issued> {
  const active = await repo.countActive(owner.id, now);
  const maxActive = effectiveTokenLimit(owner.role, owner.accessTokenLimit);
  if (active >= maxActive) return { kind: "limit", maxActive, active };

  const expiresAt = new Date(now.getTime() + spec.expiresInDays * DAY_MS);
  for (let attempt = 0; attempt < 2; attempt++) {
    const { token, tokenHash, displayPrefix } = generateToken();
    const inserted = await repo.insert({
      userId: owner.id,
      name: spec.name,
      tokenHash,
      displayPrefix,
      scopes: [MCP_SCOPE],
      origin: spec.origin,
      createdBy: spec.createdBy,
      expiresAt,
    });
    if (inserted.ok) return { kind: "ok", token, row: inserted.row };
    if (inserted.conflict === "default") return { kind: "default" };
  }
  log.error("[access-tokens] token hash collided twice");
  return { kind: "collision" };
}

async function itemFor(repo: TokenRepo, row: TokenRow, now: Date): Promise<TokenItem> {
  return toTokenItem(row, await repo.getUsers(referencedUsers([row], false)), now);
}

async function revokeAs(
  repo: TokenRepo,
  actor: Actor,
  rawId: unknown,
  now: Date,
  log: Pick<Console, "info">,
): Promise<Result> {
  const id = parseObjectId(rawId, "權杖 id");
  if (!id.ok) return id.result;
  const isAdmin = actor.role === "admin";
  const row = await repo.revoke(id.value, actor.userId, now, isAdmin ? undefined : actor.userId);
  if (!row) return tokenNotFound();
  const revokedNow = row.revokedBy === actor.userId && row.revokedAt?.getTime() === now.getTime();
  if (isAdmin && revokedNow && row.userId !== actor.userId) {
    log.info(`[access-tokens] admin=${actor.userId} revoked token=${row.id} of user=${row.userId}`);
  }
  return ok(200, { id: row.id, revokedAt: iso(row.revokedAt) });
}

// ── own tokens (any signed-in role) ─────────────────────────────────────────

/**
 * GET /api/access-tokens[?userId=]. Without userId: the caller's items, role,
 * limit and whether a default token was ever issued. With userId (admins
 * only, kept for compatibility): that user's `{ items }`.
 */
export async function listOwn(
  repo: TokenRepo,
  actor: Actor,
  input: { userId?: string | null },
  opts?: ServiceOptions,
): Promise<Result> {
  const { now } = clock(opts);
  if (input.userId !== undefined && input.userId !== null) {
    if (actor.role !== "admin") return errorResult(403, "forbidden", "僅管理員可查看其他用戶的權杖");
    const userId = parseObjectId(input.userId, "userId");
    if (!userId.ok) return userId.result;
    const rows = await repo.listByUser(userId.value);
    const users = await repo.getUsers(referencedUsers(rows, false));
    return ok(200, { items: rows.map((row) => toTokenItem(row, users, now)) });
  }

  const user = await repo.getUser(actor.userId);
  if (!user) return userNotFound();
  const [rows, active, existingDefault] = await Promise.all([
    repo.listByUser(actor.userId),
    repo.countActive(actor.userId, now),
    repo.findDefault(actor.userId),
  ]);
  const users = await repo.getUsers(referencedUsers(rows, false));
  return ok(200, {
    items: rows.map((row) => toTokenItem(row, users, now)),
    role: actor.role,
    limit: limitOf(user, active),
    defaultToken: { issued: existingDefault !== null },
  });
}

/** POST /api/access-tokens `{ name, expiresInDays? }` → 201 `{ token, item }`. */
export async function createOwn(repo: TokenRepo, actor: Actor, body: unknown, opts?: ServiceOptions): Promise<Result> {
  const { now, log } = clock(opts);
  const input = parseCreateInput(body);
  if (!input.ok) return input.result;
  const user = await repo.getUser(actor.userId);
  if (!user) return userNotFound();
  const issued = await issue(repo, user, { ...input.value, origin: "user", createdBy: actor.userId }, now, log);
  if (issued.kind === "limit") return limitError(issued.maxActive, issued.active);
  if (issued.kind !== "ok") return internal();
  return ok(201, { token: issued.token, item: await itemFor(repo, issued.row, now) });
}

/**
 * POST /api/access-tokens/default: issue the account's default token the first
 * time, and never again (not after revocation or expiry either).
 */
export async function claimDefault(
  repo: TokenRepo,
  actor: Actor,
  _input: unknown,
  opts?: ServiceOptions,
): Promise<Result> {
  const { now, log } = clock(opts);
  const user = await repo.getUser(actor.userId);
  if (!user) return userNotFound();

  const existing = await repo.findDefault(actor.userId);
  if (existing) return ok(200, { issued: false, token: null, item: await itemFor(repo, existing, now) });

  const issued = await issue(
    repo,
    user,
    { name: DEFAULT_TOKEN_NAME, expiresInDays: DEFAULT_EXPIRY_DAYS, origin: "default", createdBy: actor.userId },
    now,
    log,
  );
  if (issued.kind === "limit") return ok(200, { issued: false, token: null, item: null, reason: "limit" });
  if (issued.kind === "default") {
    // Another request created it first.
    const winner = await repo.findDefault(actor.userId);
    return ok(200, { issued: false, token: null, item: winner ? await itemFor(repo, winner, now) : null });
  }
  if (issued.kind === "collision") return internal();
  return ok(201, { issued: true, token: issued.token, item: await itemFor(repo, issued.row, now) });
}

/** DELETE /api/access-tokens/{id}: the owner's own token, or any token for an admin. */
export async function revoke(repo: TokenRepo, actor: Actor, input: { id: unknown }, opts?: ServiceOptions): Promise<Result> {
  const { now, log } = clock(opts);
  return revokeAs(repo, actor, input.id, now, log);
}

// ── admin ───────────────────────────────────────────────────────────────────

/** GET /api/admin/access-tokens?userId&role&status&origin&q&page&pageSize */
export async function adminList(
  repo: TokenRepo,
  actor: Actor,
  input: { query: URLSearchParams },
  opts?: ServiceOptions,
): Promise<Result> {
  const { now } = clock(opts);
  if (actor.role !== "admin") return forbiddenAdmin();
  const query = parseAdminListQuery(input.query);
  if (!query.ok) return query.result;
  const { total, rows } = await repo.search(query.value, now);
  const users = await repo.getUsers(referencedUsers(rows, true));
  return ok(200, {
    items: rows.map((row) => toAdminTokenItem(row, users, now)),
    total,
    page: query.value.page,
    pageSize: query.value.pageSize,
  });
}

/**
 * GET /api/admin/access-tokens/counts?userIds=<id>,<id>,... (1–200 ids) →
 * `{ counts: { [userId]: { active, total, maxActive } } }`; unknown ids are omitted.
 */
export async function adminTokenCounts(
  repo: TokenRepo,
  actor: Actor,
  input: { query: URLSearchParams },
  opts?: ServiceOptions,
): Promise<Result> {
  const { now } = clock(opts);
  if (actor.role !== "admin") return forbiddenAdmin();
  const ids = [
    ...new Set(
      (input.query.get("userIds") ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id !== ""),
    ),
  ];
  if (ids.length === 0 || ids.length > MAX_COUNT_IDS || !ids.every((id) => OBJECT_ID.test(id))) {
    return errorResult(400, "validation", "userIds 需為 1–200 個以逗號分隔的用戶 id");
  }
  const [users, found] = await Promise.all([repo.getUsers(ids), repo.countsByUser(ids, now)]);
  const counts: Record<string, { active: number; total: number; maxActive: number }> = {};
  for (const id of ids) {
    const user = users.get(id);
    if (!user) continue;
    const count = found.get(id);
    counts[id] = {
      active: count?.active ?? 0,
      total: count?.total ?? 0,
      maxActive: effectiveTokenLimit(user.role, user.accessTokenLimit),
    };
  }
  return ok(200, { counts });
}

/** GET /api/admin/users/{id}/access-tokens → `{ user, limit, items }`. */
export async function adminAccount(
  repo: TokenRepo,
  actor: Actor,
  input: { userId: unknown },
  opts?: ServiceOptions,
): Promise<Result> {
  const { now } = clock(opts);
  if (actor.role !== "admin") return forbiddenAdmin();
  const userId = parseObjectId(input.userId, "用戶 id");
  if (!userId.ok) return userId.result;
  const user = await repo.getUser(userId.value);
  if (!user) return userNotFound();
  const [rows, active] = await Promise.all([repo.listByUser(user.id), repo.countActive(user.id, now)]);
  const users = await repo.getUsers(referencedUsers(rows, false));
  return ok(200, {
    user: toOwnerSummary(user),
    limit: limitOf(user, active),
    items: rows.map((row) => toTokenItem(row, users, now)),
  });
}

/**
 * POST /api/admin/users/{id}/access-tokens `{ name, expiresInDays? }` → 201
 * `{ token, item }`. The plaintext goes to the admin once; the row records
 * origin "admin" (or "user" when the target is the admin) and createdBy.
 */
export async function adminCreate(
  repo: TokenRepo,
  actor: Actor,
  input: { userId: unknown; body: unknown },
  opts?: ServiceOptions,
): Promise<Result> {
  const { now, log } = clock(opts);
  if (actor.role !== "admin") return forbiddenAdmin();
  const userId = parseObjectId(input.userId, "用戶 id");
  if (!userId.ok) return userId.result;
  const spec = parseCreateInput(input.body);
  if (!spec.ok) return spec.result;
  const target = await repo.getUser(userId.value);
  if (!target) return userNotFound();
  const forSelf = target.id === actor.userId;
  const issued = await issue(
    repo,
    target,
    { ...spec.value, origin: forSelf ? "user" : "admin", createdBy: actor.userId },
    now,
    log,
  );
  if (issued.kind === "limit") return limitError(issued.maxActive, issued.active);
  if (issued.kind !== "ok") return internal();
  if (!forSelf) log.info(`[access-tokens] admin=${actor.userId} created token=${issued.row.id} for user=${target.id}`);
  return ok(201, { token: issued.token, item: await itemFor(repo, issued.row, now) });
}

/** PATCH /api/admin/users/{id}/access-tokens `{ limit: 0–50 | null }` → `{ limit }`. */
export async function adminSetLimit(
  repo: TokenRepo,
  actor: Actor,
  input: { userId: unknown; body: unknown },
  opts?: ServiceOptions,
): Promise<Result> {
  const { now } = clock(opts);
  if (actor.role !== "admin") return forbiddenAdmin();
  const userId = parseObjectId(input.userId, "用戶 id");
  if (!userId.ok) return userId.result;
  const limit = parseLimitInput(input.body);
  if (!limit.ok) return limit.result;
  if (!(await repo.setLimit(userId.value, limit.value))) return userNotFound();
  const user = await repo.getUser(userId.value);
  if (!user) return userNotFound();
  return ok(200, { limit: limitOf(user, await repo.countActive(user.id, now)) });
}

/** DELETE /api/admin/access-tokens/{id}: revoke any account's token. */
export async function adminRevoke(
  repo: TokenRepo,
  actor: Actor,
  input: { id: unknown },
  opts?: ServiceOptions,
): Promise<Result> {
  const { now, log } = clock(opts);
  if (actor.role !== "admin") return forbiddenAdmin();
  return revokeAs(repo, actor, input.id, now, log);
}
