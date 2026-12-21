import { Schema, type Document } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";

/** A Gemini / MCP OAuth client created by dynamic registration. */
export interface IOauthClient extends Document {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  authMethod: "client_secret_basic" | "client_secret_post" | "none";
  secretHash: string | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const OauthClientSchema = new Schema<IOauthClient>(
  {
    clientId: { type: String, required: true, unique: true },
    clientName: { type: String, default: "", maxlength: 80 },
    redirectUris: { type: [String], required: true },
    authMethod: { type: String, enum: ["client_secret_basic", "client_secret_post", "none"], required: true },
    secretHash: { type: String, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

OauthClientSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OauthClient = defineModel<IOauthClient>("OauthClient", OauthClientSchema);
