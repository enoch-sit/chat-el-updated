import { Schema, type Document } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";
import { LOG_TTL_SECONDS } from "@/models/AppApiLog";

/**
 * One event an app wrote with window.ChatElLog, stored against the account
 * that produced it. `data` is the validated JSON value the app sent
 * (lib/app-logs/custom-log-validate.ts), null when omitted.
 */
export interface IAppCustomLog extends Document {
  appId: string;
  subject: string;
  userId: string;
  displayName: string | null;
  role: string | null;
  schoolId: string | null;
  level: "info" | "warn" | "error";
  event: string;
  data: unknown;
  createdAt: Date;
}

const AppCustomLogSchema = new Schema<IAppCustomLog>(
  {
    appId: { type: String, required: true },
    subject: { type: String, required: true },
    userId: { type: String, required: true },
    displayName: { type: String, default: null },
    role: { type: String, default: null },
    schoolId: { type: String, default: null },
    level: { type: String, enum: ["info", "warn", "error"], required: true },
    event: { type: String, required: true },
    data: { type: Schema.Types.Mixed, default: null },
  },
  // minimize: false keeps empty objects inside `data`, so what is read back
  // equals what the app sent.
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

AppCustomLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: LOG_TTL_SECONDS });
AppCustomLogSchema.index({ appId: 1, createdAt: -1 });

export const AppCustomLog = defineModel<IAppCustomLog>("AppCustomLog", AppCustomLogSchema);
