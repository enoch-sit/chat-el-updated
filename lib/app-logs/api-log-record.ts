// The exact API log documents to store. Pure. Builders copy named fields
// only, so no TTS text, reference text, transcript, audio, header, cookie or
// key can ever reach a record.

import type { ShareChanges } from "@/lib/share-control";
import type { SubjectValue } from "@/lib/subjects";
import type { ApiLogKind, SpeechApiLogInput } from "@/lib/app-logs/types";

/** Who caused the record. Identity fields are re-read from the live User when stored. */
export interface ApiLogActor {
  userId: string;
  role: string;
  schoolId: string | null;
  username?: string;
  displayName?: string | null;
}

/** An API log record without the actor fields. */
export interface ApiLogBody {
  kind: ApiLogKind;
  appId: string;
  subject: string;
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

/** An API log record as stored (without _id and createdAt). */
export interface ApiLogDoc extends ApiLogBody {
  userId: string;
  displayName: string | null;
  role: string | null;
  schoolId: string | null;
}

const int = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);
const num = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

export function buildSpeechApiLog(input: SpeechApiLogInput): ApiLogBody {
  return {
    kind: "speech",
    appId: input.appId,
    subject: input.subject,
    operation: input.operation,
    endpoint: input.endpoint,
    status: input.status,
    ok: input.status === 200,
    errorCode: input.status === 200 ? null : (input.errorCode ?? null),
    latencyMs: int(input.latencyMs),
    locale: input.locale,
    characters: input.operation === "tts" ? int(input.characters) : 0,
    audioSeconds: input.operation === "tts" ? 0 : num(input.audioSeconds),
    changes: null,
    changedFields: [],
    targetCount: null,
  };
}

/** The app fields an app.update event may name. */
export const APP_FIELDS = ["title", "sub", "group", "icon", "iconBg", "html"] as const;
export type AppField = (typeof APP_FIELDS)[number];

/** Names of the fields in `patch` whose value differs from `stored` (no values). */
export function appChangedFields(
  stored: Partial<Record<AppField, unknown>>,
  patch: Partial<Record<AppField, unknown>>,
): AppField[] {
  return APP_FIELDS.filter((f) => {
    if (patch[f] === undefined) return false;
    // `.lean()` reads skip defaults: a missing sub or group is "".
    const before = stored[f] ?? (f === "sub" || f === "group" ? "" : undefined);
    return patch[f] !== before;
  });
}

export type ManagementEventInput =
  | { appId: string; subject: SubjectValue; kind: "share"; operation: "share.update"; changes: ShareChanges }
  | { appId: string; subject: SubjectValue; kind: "app"; operation: "app.update"; changedFields: AppField[] }
  | { appId: string; subject: SubjectValue; kind: "app"; operation: "assignments.update"; targetCount: number };

const SHARE_CHANGE_KEYS = [
  "sharedWithStudents",
  "classCount",
  "sharedWithColleagues",
  "sharePaused",
  "shareStartsAt",
  "shareEndsAt",
  "speechEnabled",
  "customLoggingEnabled",
] as const;

export function buildManagementEvent(e: ManagementEventInput): ApiLogBody {
  let changes: Record<string, unknown> | null = null;
  let changedFields: string[] = [];
  let targetCount: number | null = null;
  if (e.operation === "share.update") {
    changes = {};
    for (const k of SHARE_CHANGE_KEYS) if (e.changes[k] !== undefined) changes[k] = e.changes[k];
  } else if (e.operation === "app.update") {
    changedFields = APP_FIELDS.filter((f) => e.changedFields.includes(f));
  } else {
    targetCount = int(e.targetCount);
  }
  return {
    kind: e.kind,
    appId: e.appId,
    subject: e.subject,
    operation: e.operation,
    endpoint: null,
    status: null,
    ok: true,
    errorCode: null,
    latencyMs: null,
    locale: null,
    characters: 0,
    audioSeconds: 0,
    changes,
    changedFields,
    targetCount,
  };
}
