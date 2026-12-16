/**
 * Personal access tokens for the remote MCP endpoint.
 *
 * Format: "celpat_" + 32 random bytes as base64url (43 chars). Only the
 * SHA-256 hex of the full token is stored; the plaintext is shown once at
 * creation and never stored or logged. A fast unsalted hash is fine for a
 * 256-bit random secret and allows an indexed lookup.
 *
 * Pure module (node:crypto only) so tsx tests can use it with an in-memory store.
 */

import { createHash, randomBytes } from "node:crypto";

export const TOKEN_PREFIX = "celpat_";
export const TOKEN_PATTERN = /^celpat_[A-Za-z0-9_-]{43}$/;
export const TOKEN_EXPIRY_DAYS = [7, 30, 90, 365] as const;
export const DEFAULT_EXPIRY_DAYS = 90;
export const MAX_ACTIVE_TOKENS = 10;
export const MCP_SCOPE = "mcp";
/** Default number of active tokens per account, by role. MAX_ACTIVE_TOKENS is the admin/teacher value. */
export const ROLE_TOKEN_LIMITS = { admin: MAX_ACTIVE_TOKENS, teacher: MAX_ACTIVE_TOKENS, student: 5 } as const;
/** Upper bound of an admin's per-account override (User.accessTokenLimit). */
export const MAX_TOKEN_LIMIT = 50;
/** Name of the token every account is issued once, on its first claim. */
export const DEFAULT_TOKEN_NAME = "預設權杖";
/** How a token came to exist: created by its owner, the account's default token, or created by an admin. */
export const TOKEN_ORIGINS = ["user", "default", "admin"] as const;
export type TokenOrigin = (typeof TOKEN_ORIGINS)[number];
/** The active-token limit: the account's override when it is an integer, else the role default. */
export function effectiveTokenLimit(
  role: keyof typeof ROLE_TOKEN_LIMITS,
  override: number | null | undefined,
): number {
  return typeof override === "number" && Number.isInteger(override) ? override : ROLE_TOKEN_LIMITS[role];
}

/** lastUsedAt is written at most this often per token. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
/** "celpat_" plus 5 random chars: enough to tell tokens apart, far too little to guess one. */
const DISPLAY_PREFIX_LENGTH = 12;

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateToken(): { token: string; tokenHash: string; displayPrefix: string } {
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token), displayPrefix: token.slice(0, DISPLAY_PREFIX_LENGTH) };
}

/**
 * The token from an Authorization header of exactly "Bearer <token>" (scheme
 * case-insensitive, one space). Anything else, including an empty token, is null.
 */
export function parseBearer(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer ([^ ]+)$/i.exec(header);
  return match ? match[1] : null;
}

export interface TokenRecord {
  id: string;
  userId: string;
  scopes: string[];
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
}

export interface TokenStore {
  findByHash(hash: string): Promise<TokenRecord | null>;
  touch(id: string, now: Date): Promise<void>;
}

export type VerifyResult =
  | { ok: true; record: TokenRecord }
  | { ok: false; reason: "missing" | "malformed" | "unknown" | "revoked" | "expired" | "scope"; record?: TokenRecord };

/**
 * Check a raw bearer token against the store. On success, lastUsedAt is
 * refreshed when it is unset or older than 5 minutes; a failed write does not
 * fail the request (the caller may pass onTouchError to log it).
 */
export async function verifyToken(
  store: TokenStore,
  raw: string | null,
  now: Date,
  onTouchError?: (err: unknown) => void,
): Promise<VerifyResult> {
  if (!raw) return { ok: false, reason: "missing" };
  if (!TOKEN_PATTERN.test(raw)) return { ok: false, reason: "malformed" };

  const record = await store.findByHash(hashToken(raw));
  if (!record) return { ok: false, reason: "unknown" };
  if (record.revokedAt) return { ok: false, reason: "revoked", record };
  if (record.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired", record };
  if (!record.scopes.includes(MCP_SCOPE)) return { ok: false, reason: "scope", record };

  if (!record.lastUsedAt || now.getTime() - record.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    try {
      await store.touch(record.id, now);
    } catch (err) {
      onTouchError?.(err);
    }
  }
  return { ok: true, record };
}
