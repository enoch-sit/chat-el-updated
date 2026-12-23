import { Schema, type Document } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";

/** API log rows: speech calls and management events. */
export type ApiLogKind = "speech" | "share" | "app";

/** Both log collections expire rows 90 days after creation. */
export const LOG_TTL_SECONDS = 90 * 24 * 60 * 60;

/**
 * One API log record for a saved 老師自訂工具 app: a speech call made through
 * the app (any outcome after authorization) or a management event
 * (share.update, app.update, assignments.update). Written by
 * lib/app-logs/api-log.ts inside after().
 *
 * There is no text, transcript, reference text, audio, header, cookie or
 * token field on purpose.
 */
export interface IAppApiLog extends Document {
  kind: ApiLogKind;
  /** CustomTool _id as a hex string (same convention as SpeechUsage.appId). */
  appId: string;
  /** The app's stored subject. */
  subject: string;
  userId: string;
  displayName: string | null;
  role: string | null;
  schoolId: string | null;
  /** tts | recognize | pronunciation | share.update | app.update | assignments.update */
  operation: string;
  /** Speech only. */
  endpoint: string | null;
  /** HTTP status; speech only. */
  status: number | null;
  /** Speech: status === 200; management: true. */
  ok: boolean;
  errorCode: string | null;
  /** Speech only, integer milliseconds. */
  latencyMs: number | null;
  /** Speech only. */
  locale: string | null;
  /** TTS only, else 0. */
  characters: number;
  /** Recognize / pronunciation, seconds in tenths, else 0. */
  audioSeconds: number;
  /** share.update: the changed share fields (class count, never class ids). */
  changes: Record<string, unknown> | null;
  /** app.update: names of the changed fields, never their values. */
  changedFields: string[];
  /** assignments.update: number of assignment targets. */
  targetCount: number | null;
  createdAt: Date;
}

const AppApiLogSchema = new Schema<IAppApiLog>(
  {
    kind: { type: String, enum: ["speech", "share", "app"], required: true },
    appId: { type: String, required: true },
    subject: { type: String, required: true },
    userId: { type: String, required: true },
    displayName: { type: String, default: null },
    role: { type: String, default: null },
    schoolId: { type: String, default: null },
    operation: { type: String, required: true },
    endpoint: { type: String, default: null },
    status: { type: Number, default: null },
    ok: { type: Boolean, required: true },
    errorCode: { type: String, default: null },
    latencyMs: { type: Number, default: null },
    locale: { type: String, default: null },
    characters: { type: Number, default: 0 },
    audioSeconds: { type: Number, default: 0 },
    changes: { type: Schema.Types.Mixed, default: null },
    changedFields: { type: [String], default: [] },
    targetCount: { type: Number, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

AppApiLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: LOG_TTL_SECONDS });
AppApiLogSchema.index({ appId: 1, createdAt: -1 });

export const AppApiLog = defineModel<IAppApiLog>("AppApiLog", AppApiLogSchema);
