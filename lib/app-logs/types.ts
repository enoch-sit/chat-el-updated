// Wire types of the app logs (API log and custom log). Pure and client-safe.

import type { ApiErrorCode } from "@/lib/custom-tools";
import type { SpeechLocale } from "@/lib/speech/catalog";
import type { SubjectValue } from "@/lib/subjects";

export type ApiLogKind = "speech" | "share" | "app";

export const LOG_LEVELS = ["info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** What window.ChatElLog resolves `code` to when an event is not stored. */
export const LOG_RESULT_CODES = [
  "logging_unavailable",
  "draft",
  "validation",
  "too_large",
  "rate_limited",
  "failed",
  "timeout",
] as const;
export type LogResultCode = (typeof LOG_RESULT_CODES)[number];

interface ActorFields {
  userId: string;
  displayName: string | null;
  role: string | null;
  schoolId: string | null;
}

export interface ApiLogItem extends ActorFields {
  type: "api";
  id: string;
  createdAt: string;
  kind: ApiLogKind;
  operation: string;
  endpoint: string | null;
  status: number | null;
  ok: boolean;
  errorCode: string | null;
  latencyMs: number | null;
  locale: string | null;
  characters: number;
  audioSeconds: number;
  changes: Record<string, unknown> | null;
  changedFields: string[];
  targetCount: number | null;
}

export interface CustomLogItem extends ActorFields {
  type: "custom";
  id: string;
  createdAt: string;
  level: LogLevel;
  event: string;
  data: unknown;
}

export type LogItem = ApiLogItem | CustomLogItem;

/** GET /api/custom-tools/[id]/logs */
export interface LogPageResponse {
  app: { id: string; title: string; subject: SubjectValue };
  items: LogItem[];
  nextCursor: string | null;
}

export type SpeechApiOperation = "tts" | "recognize" | "pronunciation";
export type SpeechApiEndpoint = "/api/speech/tts" | "/api/speech/recognize" | "/api/speech/pronunciation";

/** One authorized speech outcome, as the speech handlers report it. */
export interface SpeechApiLogInput {
  appId: string;
  subject: SubjectValue;
  operation: SpeechApiOperation;
  endpoint: SpeechApiEndpoint;
  status: number;
  errorCode: ApiErrorCode | null;
  latencyMs: number;
  locale: SpeechLocale;
  /** TTS only, else 0. */
  characters: number;
  /** Recognize / pronunciation (tenths of a second), else 0. */
  audioSeconds: number;
}

/** Hub counts for one app over the 7 days before `now`. */
export interface LogWindowCounts {
  api: number;
  apiErrors: number;
  custom: number;
  customErrors: number;
}
