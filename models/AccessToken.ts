import { Schema, type Document, type Types } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";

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
  },
  { timestamps: true }
);

AccessTokenSchema.index({ userId: 1, createdAt: -1 });

export const AccessToken = defineModel<IAccessToken>("AccessToken", AccessTokenSchema);
