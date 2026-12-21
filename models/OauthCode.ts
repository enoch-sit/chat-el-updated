import { Schema, type Document, type Types } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";

/** A single-use OAuth authorization code. Only the SHA-256 hash is stored. */
export interface IOauthCode extends Document {
  codeHash: string;
  clientId: string;
  userId: Types.ObjectId;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const OauthCodeSchema = new Schema<IOauthCode>(
  {
    codeHash: { type: String, required: true, unique: true },
    clientId: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    redirectUri: { type: String, required: true },
    codeChallenge: { type: String, required: true },
    resource: { type: String, default: "" },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

OauthCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OauthCode = defineModel<IOauthCode>("OauthCode", OauthCodeSchema);
