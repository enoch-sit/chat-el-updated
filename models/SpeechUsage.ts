import { Schema, type Document } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";

/**
 * One Azure Speech call from a 老師自訂工具 app. Identity fields copy
 * TokenUsage so the admin report can treat both alike. There is no text,
 * transcript, reference text or audio field on purpose.
 */
export interface ISpeechUsage extends Document {
  userId: string;
  username: string;
  displayName?: string | null;
  role?: string | null;
  schoolId?: string | null;
  schoolName?: string | null;
  /** math | chinese | english | science | humanities */
  subject: string;
  /** Always "custom-tools" in this slice. */
  topic: string;
  /** Null for an unsaved draft. */
  appId: string | null;
  operation: "tts" | "recognize" | "pronunciation";
  /** en-US | zh-HK | zh-CN */
  locale: string;
  /** TTS only. */
  voice: string | null;
  /** TTS only, else 0. */
  characters: number;
  /** Recognize / pronunciation, in tenths of a second, else 0. */
  audioSeconds: number;
  endpoint: string;
  createdAt: Date;
}

const SpeechUsageSchema = new Schema<ISpeechUsage>(
  {
    userId: { type: String, required: true },
    username: { type: String, required: true },
    displayName: { type: String, default: null },
    role: { type: String, default: null },
    schoolId: { type: String, default: null },
    schoolName: { type: String, default: null },
    subject: { type: String, required: true },
    topic: { type: String, required: true, default: "custom-tools" },
    appId: { type: String, default: null },
    operation: { type: String, required: true, enum: ["tts", "recognize", "pronunciation"] },
    locale: { type: String, required: true },
    voice: { type: String, default: null },
    characters: { type: Number, required: true, default: 0 },
    audioSeconds: { type: Number, required: true, default: 0 },
    endpoint: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Monthly per-account totals.
SpeechUsageSchema.index({ userId: 1, createdAt: -1 });
SpeechUsageSchema.index({ createdAt: -1 });
SpeechUsageSchema.index({ schoolId: 1, createdAt: -1 });
SpeechUsageSchema.index({ subject: 1, createdAt: -1 });

export const SpeechUsage = defineModel<ISpeechUsage>("SpeechUsage", SpeechUsageSchema);
