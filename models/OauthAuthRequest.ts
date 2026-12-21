import { Schema, type Document } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";

/** A pending Gemini / MCP authorize request, held until the user signs in. */
export interface IOauthAuthRequest extends Document {
  requestId: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  resource: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const OauthAuthRequestSchema = new Schema<IOauthAuthRequest>(
  {
    requestId: { type: String, required: true, unique: true },
    clientId: { type: String, required: true },
    redirectUri: { type: String, required: true },
    state: { type: String, default: "" },
    codeChallenge: { type: String, required: true },
    resource: { type: String, default: "" },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

OauthAuthRequestSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OauthAuthRequest = defineModel<IOauthAuthRequest>("OauthAuthRequest", OauthAuthRequestSchema);
