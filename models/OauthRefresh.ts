import { Schema, type Document, type Types } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";

/** A refresh token for a Gemini / MCP OAuth grant. Only the SHA-256 hash is stored. */
export interface IOauthRefresh extends Document {
  tokenHash: string;
  clientId: string;
  userId: Types.ObjectId;
  accessTokenId: Types.ObjectId;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const OauthRefreshSchema = new Schema<IOauthRefresh>(
  {
    tokenHash: { type: String, required: true, unique: true },
    clientId: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    accessTokenId: { type: Schema.Types.ObjectId, ref: "AccessToken", required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

OauthRefreshSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OauthRefresh = defineModel<IOauthRefresh>("OauthRefresh", OauthRefreshSchema);
