// Shared fakes for the speech handler checks. No checks of its own.
import mongoose from "mongoose";
import { jsonError } from "@/lib/custom-tools";
import { accessSource, permissionsFor, type AppRecord, type AppViewer } from "@/lib/custom-tools-policy";
import type { SpeechClient } from "@/lib/speech/azure-client";
import { parseSpeechEnv, type SpeechConfig } from "@/lib/speech/env";
import type { SpeechDeps } from "@/lib/speech/handlers";
import type { QuotaDecision, QuotaInput } from "@/lib/speech/quota";
import { createMemoryRateLimiter } from "@/lib/speech/rate-limit-core";
import type { SpeechUsageInput } from "@/lib/speech/usage-record";
import { encodeWav16kMono } from "@/lib/speech/wav";
import type { SessionPayload } from "@/lib/session";
import { SUBJECTS, type SubjectValue } from "@/lib/subjects";
import type { SpeechApiLogInput } from "@/lib/app-logs/types";
import { fakeKey } from "./harness";

/** An app record plus the per-app speech switch (missing = on). */
export type FakeApp = AppRecord & { speechEnabled?: boolean };

export const ALL_SUBJECTS: SubjectValue[] = SUBJECTS.map((s) => s.value);

const hex = (prefix: string, n: number) => `${prefix}${String(n).padStart(24 - prefix.length, "0")}`;
export const SCHOOL_A = hex("5c0a", 1);
export const CLASS_1 = hex("c1a5", 1);

export const VIEWERS: Record<string, AppViewer> = {
  admin: { userId: hex("ad", 1), role: "admin", schoolId: null, classIds: [], subjects: ALL_SUBJECTS, disabledTopics: [] },
  teacher: { userId: hex("a1", 1), role: "teacher", schoolId: SCHOOL_A, classIds: [CLASS_1], subjects: ALL_SUBJECTS, disabledTopics: [] },
  teacherClosed: {
    userId: hex("a1", 2),
    role: "teacher",
    schoolId: SCHOOL_A,
    classIds: [],
    subjects: ALL_SUBJECTS,
    disabledTopics: ["english:custom-tools"],
  },
  student: { userId: hex("a5", 1), role: "student", schoolId: SCHOOL_A, classIds: [CLASS_1], subjects: ALL_SUBJECTS, disabledTopics: [] },
  studentOther: { userId: hex("a5", 2), role: "student", schoolId: SCHOOL_A, classIds: [], subjects: ALL_SUBJECTS, disabledTopics: [] },
};

export function sessionFor(viewer: AppViewer): SessionPayload {
  return {
    userId: viewer.userId,
    username: `u-${viewer.userId.slice(-4)}`,
    role: viewer.role,
    displayName: "Fake",
    schoolId: viewer.schoolId,
    schoolName: viewer.schoolId ? "School A" : null,
    subjects: viewer.subjects,
    expiresAt: new Date(Date.now() + 3600_000),
  } as SessionPayload;
}

/** App records by id; the creator is VIEWERS.teacher at SCHOOL_A. */
export const APPS: Record<string, FakeApp> = {
  [hex("e0", 1)]: {
    subject: "english",
    userId: VIEWERS.teacher!.userId,
    authorSchoolId: SCHOOL_A,
    sharedWithStudents: true,
    sharedClassIds: [CLASS_1],
  },
  [hex("e0", 2)]: { subject: "math", userId: VIEWERS.teacher!.userId, authorSchoolId: SCHOOL_A },
};
export const SHARED_APP = hex("e0", 1);
export const PRIVATE_APP = hex("e0", 2);
export const MISSING_APP = hex("e0", 9);

/** Mirrors loadAppForViewer: id check, lookup, the real policy, one 404 for every failure. */
export function fakeLoadReadableApp(store: Record<string, FakeApp> = APPS): SpeechDeps["loadReadableApp"] {
  return async (viewer, appId) => {
    const notFound = { ok: false as const, response: jsonError("Not found", 404, "not_found") };
    if (!mongoose.isValidObjectId(appId)) return notFound;
    const app = store[appId];
    if (!app) return notFound;
    const perms = permissionsFor(viewer, app);
    if (!perms.canRead || !accessSource(viewer, app)) return notFound;
    return { ok: true, subject: app.subject ?? "math", speechEnabled: app.speechEnabled !== false, canEdit: perms.canEdit };
  };
}

export interface Spies {
  key: string;
  quotaCalls: QuotaInput[];
  clientCalls: { op: string; args: unknown }[];
  recorded: SpeechUsageInput[];
  /** API log inputs reported by the handlers. */
  apiLogs: SpeechApiLogInput[];
  order: string[];
}

export interface FakeOptions {
  viewer?: AppViewer | null;
  config?: SpeechConfig;
  quota?: (input: QuotaInput) => Promise<QuotaDecision>;
  client?: Partial<SpeechClient>;
  rateLimit?: SpeechDeps["rateLimit"];
  recordUsage?: (input: SpeechUsageInput) => void;
  recordApiLog?: (input: SpeechApiLogInput) => void;
  store?: Record<string, FakeApp>;
  now?: number | (() => number);
}

export const AZURE_RECOGNIZED = {
  RecognitionStatus: "Success",
  DisplayText: "Good morning.",
  NBest: [{ Display: "Good morning." }],
};

export const AZURE_ASSESSED = {
  RecognitionStatus: "Success",
  DisplayText: "Good morning.",
  NBest: [
    {
      Display: "Good morning.",
      PronunciationAssessment: { AccuracyScore: 92, FluencyScore: 88, CompletenessScore: 100, PronScore: 91.4 },
      Words: [
        { Word: "Good", PronunciationAssessment: { AccuracyScore: 95, ErrorType: "None" } },
        { Word: "morning", PronunciationAssessment: { AccuracyScore: 89, ErrorType: "None" } },
      ],
    },
  ],
};

export function makeFakeDeps(opts: FakeOptions = {}): { deps: SpeechDeps; spies: Spies } {
  const key = fakeKey();
  const spies: Spies = { key, quotaCalls: [], clientCalls: [], recorded: [], apiLogs: [], order: [] };
  const viewer = opts.viewer === undefined ? VIEWERS.teacher! : opts.viewer;
  const config = opts.config ?? parseSpeechEnv({ AZURE_SPEECH_KEY: key, AZURE_SPEECH_REGION: "eastasia" }, () => {});
  const client: SpeechClient = {
    async synthesize(args) {
      spies.order.push("client");
      spies.clientCalls.push({ op: "tts", args });
      if (opts.client?.synthesize) return opts.client.synthesize(args);
      return new Uint8Array([0xff, 0xfb, 0x90, 0x00]).buffer;
    },
    async recognize(args) {
      spies.order.push("client");
      spies.clientCalls.push({ op: "recognize", args });
      if (opts.client?.recognize) return opts.client.recognize(args);
      return AZURE_RECOGNIZED;
    },
    async assess(args) {
      spies.order.push("client");
      spies.clientCalls.push({ op: "pronunciation", args });
      if (opts.client?.assess) return opts.client.assess(args);
      return AZURE_ASSESSED;
    },
  };
  const deps: SpeechDeps = {
    config: () => config,
    session: async () => (viewer ? sessionFor(viewer) : null),
    resolveViewer: async () =>
      viewer ? { ok: true, viewer } : { ok: false, response: jsonError("未登錄", 401, "unauthorized") },
    loadReadableApp: fakeLoadReadableApp(opts.store),
    rateLimit: opts.rateLimit ?? createMemoryRateLimiter(),
    quota: async (input) => {
      spies.order.push("quota");
      spies.quotaCalls.push(input);
      return opts.quota ? opts.quota(input) : { allowed: true };
    },
    client,
    recordUsage: (input) => {
      spies.recorded.push(input);
      opts.recordUsage?.(input);
    },
    recordApiLog: (input) => {
      spies.apiLogs.push(input);
      opts.recordApiLog?.(input);
    },
    now: () => (typeof opts.now === "function" ? opts.now() : (opts.now ?? Date.now())),
  };
  return { deps, spies };
}

// ------------------------------------------------------------- requests

export function ttsRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/speech/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** A valid WAV of `seconds` (16 kHz mono 16-bit). */
export function wavBytes(seconds = 1): Uint8Array {
  const n = Math.round(seconds * 16000);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = Math.sin(i / 10) * 0.3;
  return encodeWav16kMono(samples);
}

export function audioRequest(
  route: "recognize" | "pronunciation",
  fields: Record<string, string>,
  audio: Uint8Array | null = wavBytes(),
  headers: Record<string, string> = {},
): Request {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (audio) form.append("audio", new Blob([audio as unknown as BlobPart], { type: "audio/wav" }), "a.wav");
  return new Request(`http://localhost/api/speech/${route}`, { method: "POST", body: form, headers });
}

export async function bodyJson(res: Response): Promise<{ error?: string; code?: string } & Record<string, unknown>> {
  return (await res.clone().json()) as { error?: string; code?: string } & Record<string, unknown>;
}
