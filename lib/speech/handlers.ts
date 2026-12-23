// /api/speech/* minus the wiring. Everything that touches the session, the
// database or Azure comes in through `deps`, so scripts/checks/speech/* can
// run these handlers with fakes. No "server-only" and no model imports here;
// lib/speech/service.ts passes the real implementations.
//
// Check order for every POST route:
//   Bearer header -> session -> viewer -> available -> rate limit ->
//   Content-Length cap -> parse / validate -> authorize -> per-app speech
//   switch -> quota -> Azure -> record usage (after the response is built).
//
// Once a request with an appId has passed authorization, every outcome
// (switch off, quota, Azure failure, success) returns through one `finish`
// closure that reports exactly one API log record for the app. Drafts and
// earlier denials are never API-logged.

import { jsonError, parseSubjectParam, type ApiErrorCode } from "@/lib/custom-tools";
import { canCreate, type AppViewer } from "@/lib/custom-tools-policy";
import type { SpeechApiEndpoint, SpeechApiLogInput, SpeechApiOperation } from "@/lib/app-logs/types";
import { speechRuntimeAllowed } from "@/lib/share-control";
import {
  CURATED_VOICES,
  PRONUNCIATION_LOCALES,
  SPEECH_BODY_CAPS,
  SPEECH_LIMITS,
  SPEECH_LOCALES,
  type SpeechLocale,
} from "@/lib/speech/catalog";
import { SpeechClientError, type SpeechClient, type SpeechClientOperation } from "@/lib/speech/azure-client";
import { normalizePronunciation, normalizeRecognition } from "@/lib/speech/azure-parse";
import type { SpeechConfig } from "@/lib/speech/env";
import type { QuotaDecision, QuotaInput } from "@/lib/speech/quota";
import type { RateLimitFn } from "@/lib/speech/rate-limit-core";
import { buildSsml } from "@/lib/speech/ssml";
import type { SpeechUsageInput } from "@/lib/speech/usage-record";
import { parsePronunciationFields, parseRecognizeFields, parseTtsBody } from "@/lib/speech/validate";
import { audioTenths, parseWav, WAV_BYTES_PER_SECOND } from "@/lib/speech/wav";
import type { SubjectValue } from "@/lib/subjects";
import type { SessionPayload } from "@/lib/session";

export interface SpeechDeps {
  config(): SpeechConfig;
  /** Cookie session only. */
  session(): Promise<SessionPayload | null>;
  resolveViewer(): Promise<{ ok: true; viewer: AppViewer } | { ok: false; response: Response }>;
  /**
   * Failure = loadAppForViewer's 404 `not_found`, passed through unchanged.
   * `speechEnabled` is the app's per-app switch; `canEdit` the caller's edit
   * permission (owner and admins may always test speech).
   */
  loadReadableApp(
    viewer: AppViewer,
    appId: string,
  ): Promise<
    { ok: true; subject: SubjectValue; speechEnabled: boolean; canEdit: boolean } | { ok: false; response: Response }
  >;
  rateLimit: RateLimitFn;
  quota(input: QuotaInput): Promise<QuotaDecision>;
  client: SpeechClient;
  /** Must not block the response; the real one defers with next/server after(). */
  recordUsage(input: SpeechUsageInput): void;
  /** One API log record per authorized outcome; must not block or throw. */
  recordApiLog(input: SpeechApiLogInput): void;
  now(): number;
}

const NO_STORE = { "Cache-Control": "no-store" };

function okJson(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json", ...NO_STORE },
  });
}

const validation = (message = "請求格式錯誤") => jsonError(message, 400, "validation");
const tooLarge = (message = "內容太大") => jsonError(message, 413, "too_large");

type Gate = { ok: true; viewer: AppViewer; session: SessionPayload } | { ok: false; response: Response };

/** Steps 1-3: no Bearer callers, a cookie session, a DB-fresh viewer. */
async function authenticate(req: Request, deps: SpeechDeps): Promise<Gate> {
  const auth = req.headers.get("authorization");
  if (auth && /^bearer\s/i.test(auth.trim())) return { ok: false, response: jsonError("未登錄", 401, "unauthorized") };
  const session = await deps.session();
  if (!session) return { ok: false, response: jsonError("未登錄", 401, "unauthorized") };
  const viewer = await deps.resolveViewer();
  if (!viewer.ok) return viewer;
  return { ok: true, viewer: viewer.viewer, session };
}

/** Steps 1-6 shared by the POST routes, up to reading the body. */
async function admit(
  req: Request,
  deps: SpeechDeps,
  cap: number,
): Promise<{ ok: true; viewer: AppViewer; body: ArrayBuffer } | { ok: false; response: Response }> {
  const gate = await authenticate(req, deps);
  if (!gate.ok) return gate;
  if (!deps.config().available) return { ok: false, response: jsonError("語音功能未啟用", 503, "speech_unavailable") };
  const limited = await deps.rateLimit(gate.viewer.userId, deps.now());
  if (!limited.allowed) {
    const response = jsonError("請稍後再試", 429, "rate_limited");
    response.headers.set("Retry-After", String(limited.retryAfterSeconds));
    return { ok: false, response };
  }
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > cap) return { ok: false, response: tooLarge() };
  let body: ArrayBuffer;
  try {
    body = await req.arrayBuffer();
  } catch {
    return { ok: false, response: validation() };
  }
  // A body sent without Content-Length is held to the same cap.
  if (body.byteLength > cap) return { ok: false, response: tooLarge() };
  return { ok: true, viewer: gate.viewer, body };
}

/** The app's stored subject for an appId request; Create_Permission for a draft. */
type Authorized = { ok: true; subject: SubjectValue; appId: string | null; speechEnabled: boolean; canEdit: boolean };

async function authorizeSpeech(
  viewer: AppViewer,
  deps: SpeechDeps,
  input: { appId: string | null; subject: unknown },
): Promise<Authorized | { ok: false; response: Response }> {
  if (input.appId !== null) {
    // Malformed id, missing app and unreadable app all come back as the same
    // loadAppForViewer response; it is returned unchanged.
    const app = await deps.loadReadableApp(viewer, input.appId);
    if (!app.ok) return { ok: false, response: app.response };
    return { ok: true, subject: app.subject, appId: input.appId, speechEnabled: app.speechEnabled, canEdit: app.canEdit };
  }
  const parsed = parseSubjectParam(input.subject, { allowAll: false, fallback: "math" });
  if (input.subject === undefined || input.subject === null || input.subject === "" || !parsed.ok) {
    return { ok: false, response: validation() };
  }
  const subject = parsed.subject as SubjectValue;
  if (!canCreate(viewer, subject)) {
    return { ok: false, response: jsonError("無權使用此應用的語音功能", 403, "forbidden") };
  }
  // Drafts are governed by Create_Permission only; the per-app switch does not apply.
  return { ok: true, subject, appId: null, speechEnabled: true, canEdit: true };
}

type Finish = (response: Response, errorCode: ApiErrorCode | null) => Response;

/**
 * The single exit after authorization. For a saved app it reports one API log
 * record with the response status, the known error code, the latency and the
 * request's units; drafts pass through unlogged.
 */
function finisher(
  deps: SpeechDeps,
  startedAt: number,
  auth: Authorized,
  base: {
    operation: SpeechApiOperation;
    endpoint: SpeechApiEndpoint;
    locale: SpeechLocale;
    characters: number;
    audioSeconds: number;
  },
): Finish {
  let done = false;
  return (response, errorCode) => {
    if (auth.appId === null || done) return response;
    done = true;
    try {
      deps.recordApiLog({
        appId: auth.appId,
        subject: auth.subject,
        operation: base.operation,
        endpoint: base.endpoint,
        status: response.status,
        errorCode: response.status === 200 ? null : errorCode,
        latencyMs: Math.max(0, Math.round(deps.now() - startedAt)),
        locale: base.locale,
        characters: base.characters,
        audioSeconds: base.audioSeconds,
      });
    } catch {
      console.error("[app-api-log] Failed to record", { kind: "speech", operation: base.operation, appId: auth.appId });
    }
    return response;
  };
}

/** The per-app speech switch: off for callers who cannot edit the app. */
function speechSwitchedOff(auth: Authorized): boolean {
  return auth.appId !== null && !speechRuntimeAllowed({ speechEnabled: auth.speechEnabled }, auth.canEdit);
}

const speechOff = () => jsonError("此應用已關閉語音功能", 403, "speech_unavailable");

async function checkQuota(
  viewer: AppViewer,
  deps: SpeechDeps,
  operation: SpeechClientOperation,
  estimatedUnits: QuotaInput["estimatedUnits"],
): Promise<Response | null> {
  const decision = await deps.quota({
    userId: viewer.userId,
    role: viewer.role,
    schoolId: viewer.schoolId,
    operation,
    estimatedUnits,
  });
  return decision.allowed ? null : jsonError("本月語音用量已達上限", 429, "quota_exceeded");
}

function azureFailure(operation: SpeechClientOperation, locale: SpeechLocale, error: unknown): Response {
  const status = error instanceof SpeechClientError ? error.status : "network";
  console.warn("[speech]", { operation, status, locale });
  return jsonError("Speech service error", status === "timeout" ? 504 : 502, "speech_failed");
}

function record(deps: SpeechDeps, input: SpeechUsageInput) {
  try {
    deps.recordUsage(input);
  } catch {
    console.error("[speech-usage] Failed to record", { operation: input.operation, endpoint: input.endpoint });
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------ status

export async function handleSpeechStatus(req: Request, deps: SpeechDeps): Promise<Response> {
  const gate = await authenticate(req, deps);
  if (!gate.ok) return gate.response;
  let available = deps.config().available;
  const appId = new URL(req.url).searchParams.get("appId");
  if (appId !== null) {
    // Same 404 as every other route for an id the caller cannot read.
    const app = await deps.loadReadableApp(gate.viewer, appId);
    if (!app.ok) return app.response;
    available = available && speechRuntimeAllowed({ speechEnabled: app.speechEnabled }, app.canEdit);
  }
  return okJson({
    available,
    locales: [...SPEECH_LOCALES],
    voices: CURATED_VOICES,
    pronunciationLocales: [...PRONUNCIATION_LOCALES],
    limits: {
      ttsMaxChars: SPEECH_LIMITS.ttsMaxChars,
      referenceTextMaxChars: SPEECH_LIMITS.referenceTextMaxChars,
      audioMaxBytes: SPEECH_LIMITS.audioMaxBytes,
      audioMaxSeconds: SPEECH_LIMITS.audioMaxSeconds,
      audioMinSeconds: SPEECH_LIMITS.audioMinSeconds,
      recordDefaultSeconds: SPEECH_LIMITS.recordDefaultSeconds,
    },
  });
}

// --------------------------------------------------------------------- tts

export async function handleSpeechTts(req: Request, deps: SpeechDeps): Promise<Response> {
  const startedAt = deps.now();
  const admitted = await admit(req, deps, SPEECH_BODY_CAPS.tts);
  if (!admitted.ok) return admitted.response;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(admitted.body));
  } catch {
    return validation();
  }
  const parsed = parseTtsBody(raw);
  if (!parsed.ok) return validation();
  const input = parsed.value;
  const auth = await authorizeSpeech(admitted.viewer, deps, input);
  if (!auth.ok) return auth.response;
  const finish = finisher(deps, startedAt, auth, {
    operation: "tts",
    endpoint: "/api/speech/tts",
    locale: input.locale,
    characters: input.text.length,
    audioSeconds: 0,
  });
  if (speechSwitchedOff(auth)) return finish(speechOff(), "speech_unavailable");
  const denied = await checkQuota(admitted.viewer, deps, "tts", { characters: input.text.length });
  if (denied) return finish(denied, "quota_exceeded");

  let audio: ArrayBuffer;
  try {
    audio = await deps.client.synthesize({ ssml: buildSsml(input), locale: input.locale });
  } catch (error) {
    return finish(azureFailure("tts", input.locale, error), "speech_failed");
  }
  const response = new Response(audio, {
    status: 200,
    headers: { "Content-Type": "audio/mpeg", "Content-Length": String(audio.byteLength), ...NO_STORE },
  });
  record(deps, {
    subject: auth.subject,
    appId: auth.appId,
    operation: "tts",
    locale: input.locale,
    voice: input.voice,
    text: input.text,
    endpoint: "/api/speech/tts",
  });
  return finish(response, null);
}

// ---------------------------------------------------------- audio routes

async function readForm(body: ArrayBuffer, req: Request): Promise<FormData | null> {
  const type = req.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data/i.test(type)) return null;
  try {
    return await new Response(body, { headers: { "Content-Type": type } }).formData();
  } catch {
    return null;
  }
}

async function readWav(audio: File) {
  if (audio.size > SPEECH_LIMITS.audioMaxBytes) return { ok: false as const, response: tooLarge("錄音太長") };
  const bytes = new Uint8Array(await audio.arrayBuffer());
  const wav = parseWav(bytes);
  if (!wav.ok) {
    return {
      ok: false as const,
      response: wav.status === 413 ? tooLarge("錄音太長") : validation("錄音格式無效或太短"),
    };
  }
  return { ok: true as const, bytes, wav };
}

export async function handleSpeechRecognize(req: Request, deps: SpeechDeps): Promise<Response> {
  const startedAt = deps.now();
  const admitted = await admit(req, deps, SPEECH_BODY_CAPS.audio);
  if (!admitted.ok) return admitted.response;
  const form = await readForm(admitted.body, req);
  if (!form) return validation();
  const parsed = parseRecognizeFields(form);
  if (!parsed.ok) return validation();
  const input = parsed.value;
  const audio = await readWav(input.audio);
  if (!audio.ok) return audio.response;
  const auth = await authorizeSpeech(admitted.viewer, deps, input);
  if (!auth.ok) return auth.response;
  const finish = finisher(deps, startedAt, auth, {
    operation: "recognize",
    endpoint: "/api/speech/recognize",
    locale: input.locale,
    characters: 0,
    audioSeconds: audioTenths(audio.wav.dataBytes) / 10,
  });
  if (speechSwitchedOff(auth)) return finish(speechOff(), "speech_unavailable");
  const denied = await checkQuota(admitted.viewer, deps, "recognize", { audioSeconds: audio.wav.durationSeconds });
  if (denied) return finish(denied, "quota_exceeded");

  let raw: unknown;
  try {
    raw = await deps.client.recognize({ wav: audio.bytes, locale: input.locale });
  } catch (error) {
    return finish(azureFailure("recognize", input.locale, error), "speech_failed");
  }
  const result = normalizeRecognition(raw);
  if (result.status === "error") {
    console.warn("[speech]", { operation: "recognize", status: "bad_response", locale: input.locale });
    return finish(jsonError("Speech service error", 502, "speech_failed"), "speech_failed");
  }
  const durationSeconds = round2(audio.wav.dataBytes / WAV_BYTES_PER_SECOND);
  const response =
    result.status === "ok"
      ? okJson({ text: result.text, durationSeconds })
      : okJson({ text: "", durationSeconds, noMatch: true });
  record(deps, {
    subject: auth.subject,
    appId: auth.appId,
    operation: "recognize",
    locale: input.locale,
    audioDataBytes: audio.wav.dataBytes,
    endpoint: "/api/speech/recognize",
  });
  return finish(response, null);
}

export async function handleSpeechPronunciation(req: Request, deps: SpeechDeps): Promise<Response> {
  const startedAt = deps.now();
  const admitted = await admit(req, deps, SPEECH_BODY_CAPS.audio);
  if (!admitted.ok) return admitted.response;
  const form = await readForm(admitted.body, req);
  if (!form) return validation();
  const parsed = parsePronunciationFields(form);
  if (!parsed.ok) return validation();
  const input = parsed.value;
  const audio = await readWav(input.audio);
  if (!audio.ok) return audio.response;
  const auth = await authorizeSpeech(admitted.viewer, deps, input);
  if (!auth.ok) return auth.response;
  const finish = finisher(deps, startedAt, auth, {
    operation: "pronunciation",
    endpoint: "/api/speech/pronunciation",
    locale: input.locale,
    characters: 0,
    audioSeconds: audioTenths(audio.wav.dataBytes) / 10,
  });
  if (speechSwitchedOff(auth)) return finish(speechOff(), "speech_unavailable");
  const denied = await checkQuota(admitted.viewer, deps, "pronunciation", { audioSeconds: audio.wav.durationSeconds });
  if (denied) return finish(denied, "quota_exceeded");

  let raw: unknown;
  try {
    raw = await deps.client.assess({ wav: audio.bytes, locale: input.locale, referenceText: input.referenceText });
  } catch (error) {
    return finish(azureFailure("pronunciation", input.locale, error), "speech_failed");
  }
  const result = normalizePronunciation(raw);
  if (result.status === "error") {
    console.warn("[speech]", { operation: "pronunciation", status: "bad_response", locale: input.locale });
    return finish(jsonError("Speech service error", 502, "speech_failed"), "speech_failed");
  }
  const durationSeconds = round2(audio.wav.dataBytes / WAV_BYTES_PER_SECOND);
  const response =
    result.status === "ok"
      ? okJson({ ...result.result, durationSeconds })
      : okJson({
          recognizedText: "",
          accuracyScore: 0,
          fluencyScore: 0,
          completenessScore: 0,
          pronunciationScore: 0,
          words: [],
          durationSeconds,
          noMatch: true,
        });
  record(deps, {
    subject: auth.subject,
    appId: auth.appId,
    operation: "pronunciation",
    locale: input.locale,
    audioDataBytes: audio.wav.dataBytes,
    endpoint: "/api/speech/pronunciation",
  });
  return finish(response, null);
}
