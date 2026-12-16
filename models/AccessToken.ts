import { Schema, type Document, type Types } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";
import { TOKEN_ORIGINS, type TokenOrigin } from "@/lib/mcp/tokens";

/**
 * A personal access token for the remote MCP endpoint (/api/mcp). Only the
 * SHA-256 hex of the token is stored; the plaintext is shown once at creation
 * (lib/mcp/tokens.ts). Rows are kept after revocation for audit.
 */
export interface IAccessToken extends Document {
  userId: Types.ObjectId;
  /** Owner-chosen label, e.g. "Kiro on my laptop". */
  name: string;
  tokenHash: string;
  /** First 12 chars of the token ("celpat_" + 5), to tell tokens apart. */
  displayPrefix: string;
  scopes: string[];
  expiresAt: Date;
  /** Approximate: written at most every 5 minutes. */
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  /** "user" (owner-created), "default" (the account's one default token) or "admin". Missing on old rows = "user". */
  origin: TokenOrigin;
  /** Who created it. Null on old rows, which means the owner. */
  createdBy: Types.ObjectId | null;
  /** Who revoked it (the owner or an admin). Null until revoked, and on old rows. */
  revokedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const AccessTokenSchema = new Schema<IAccessToken>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    tokenHash: { type: String, required: true, unique: true },
    displayPrefix: { type: String, required: true },
    scopes: { type: [String], default: ["mcp"] },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    origin: { type: String, enum: TOKEN_ORIGINS, default: "user" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    revokedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

AccessTokenSchema.index({ userId: 1, createdAt: -1 });
// At most one default token per account, ever: concurrent claims race on this
// index and the loser re-reads (lib/access-tokens/service.ts claimDefault).
// Named, so it coexists with the plain userId index above (MongoDB 5.0+ allows
// the same key pattern with a different partialFilterExpression).
AccessTokenSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { origin: "default" }, name: "userId_default_unique" },
);
// The admin list across all accounts: newest first, _id as tie-breaker.
AccessTokenSchema.index({ createdAt: -1, _id: -1 });

export const AccessToken = defineModel<IAccessToken>("AccessToken", AccessTokenSchema);
