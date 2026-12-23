// Feature: teacher-app-hub-logs-share, Property 13: Exactly one API log per authorized speech outcome
import assert from "node:assert/strict";
import fc from "fast-check";
import { SpeechClientError } from "@/lib/speech/azure-client";
import { parseSpeechEnv } from "@/lib/speech/env";
import { handleSpeechPronunciation, handleSpeechRecognize, handleSpeechTts } from "@/lib/speech/handlers";
import { audioTenths } from "@/lib/speech/wav";
import { propAsync } from "../speech/harness";
import {
  audioRequest,
  makeFakeDeps,
  MISSING_APP,
  ttsRequest,
  VIEWERS,
  wavBytes,
  type FakeApp,
  type FakeOptions,
} from "../speech/fakes";

const APP = "e00000000000000000000088";
const STORE: Record<string, FakeApp> = {
  [APP]: {
    subject: "science",
    userId: VIEWERS.teacher!.userId,
    authorSchoolId: VIEWERS.teacher!.schoolId,
    sharedWithStudents: true,
    sharedClassIds: [...VIEWERS.student!.classIds],
    speechEnabled: false,
  },
};

type Behavior =
  | "bearer"
  | "noSession"
  | "unavailable"
  | "rateLimited"
  | "invalid"
  | "notFound"
  | "draft"
  | "switchOff"
  | "quota"
  | "azure500"
  | "timeout"
  | "badResponse"
  | "success";
type Route = "tts" | "recognize" | "pronunciation";

const AUTHORIZED: Behavior[] = ["switchOff", "quota", "azure500", "timeout", "badResponse", "success"];

function setup(route: Route, b: Behavior, seconds: number) {
  let clock = 1_000_000;
  const opts: FakeOptions = {
    store: STORE,
    // Owner by default (switch does not apply); a pupil for the switch case.
    viewer: b === "noSession" ? null : b === "switchOff" ? VIEWERS.student! : VIEWERS.teacher!,
    now: () => (clock += 7),
  };
  if (b === "unavailable") opts.config = parseSpeechEnv({}, () => {});
  if (b === "rateLimited") opts.rateLimit = async () => ({ allowed: false, retryAfterSeconds: 3 });
  if (b === "quota") opts.quota = async () => ({ allowed: false, reason: "monthly_cap" });
  const op = route === "tts" ? "tts" : route;
  const fail = (status: 500 | "timeout") => async () => Promise.reject(new SpeechClientError(op, status, "en-US"));
  if (b === "azure500" || b === "timeout") {
    const f = fail(b === "azure500" ? 500 : "timeout");
    opts.client = { synthesize: f, recognize: f, assess: f };
  }
  if (b === "badResponse") {
    opts.client = { recognize: async () => ({ nonsense: true }), assess: async () => ({ nonsense: true }), synthesize: fail(500) };
  }
  const { deps, spies } = makeFakeDeps(opts);
  const appId = b === "draft" ? undefined : b === "notFound" ? MISSING_APP : APP;
  const target: Record<string, string> = appId ? { appId } : { subject: "science" };
  const headers: Record<string, string> = b === "bearer" ? { Authorization: "Bearer x" } : {};
  let req: Request;
  if (route === "tts") {
    req = ttsRequest(b === "invalid" ? { text: "", locale: "en-US", ...target } : { text: "  Good morning  ", locale: "en-US", ...target }, headers);
  } else {
    const fields: Record<string, string> = { locale: b === "invalid" ? "xx-XX" : "en-US", ...target };
    if (route === "pronunciation") fields.referenceText = "Good morning";
    req = audioRequest(route, fields, wavBytes(seconds), headers);
  }
  return { deps, spies, req };
}

propAsync(
  "recordApiLog is called once for an authorized app request, never otherwise",
  fc.record({
    route: fc.constantFrom<Route>("tts", "recognize", "pronunciation"),
    behavior: fc.constantFrom<Behavior>(
      "bearer",
      "noSession",
      "unavailable",
      "rateLimited",
      "invalid",
      "notFound",
      "draft",
      "switchOff",
      "quota",
      "azure500",
      "timeout",
      "badResponse",
      "success",
    ),
    seconds: fc.constantFrom(0.5, 1, 1.37),
  }),
  async ({ route, behavior, seconds }) => {
    // TTS has no bad-response path from the client.
    const b: Behavior = route === "tts" && behavior === "badResponse" ? "success" : behavior;
    const { deps, spies, req } = setup(route, b, seconds);
    const handler = route === "tts" ? handleSpeechTts : route === "recognize" ? handleSpeechRecognize : handleSpeechPronunciation;
    const warn = console.warn;
    console.warn = () => {};
    let res: Response;
    try {
      res = await handler(req, deps);
    } finally {
      console.warn = warn;
    }
    if (!AUTHORIZED.includes(b)) {
      assert.equal(spies.apiLogs.length, 0, `${b} must not log`);
      return;
    }
    assert.equal(spies.apiLogs.length, 1, `${b} logs once`);
    const log = spies.apiLogs[0]!;
    assert.equal(log.status, res.status);
    assert.equal(log.status === 200, b === "success");
    assert.equal(log.errorCode === null, res.status === 200);
    assert.ok(Number.isInteger(log.latencyMs) && log.latencyMs >= 0);
    assert.equal(log.subject, "science");
    assert.equal(log.appId, APP);
    assert.equal(log.operation, route);
    assert.equal(log.endpoint, `/api/speech/${route}`);
    if (route === "tts") {
      assert.equal(log.characters, "Good morning".length);
      assert.equal(log.audioSeconds, 0);
    } else {
      const dataBytes = Math.round(seconds * 16000) * 2;
      assert.equal(log.characters, 0);
      assert.equal(log.audioSeconds, audioTenths(dataBytes) / 10);
      assert.equal(log.audioSeconds, Math.ceil(dataBytes / 3200) / 10);
    }
    const expectedCode: Record<string, string> = {
      switchOff: "speech_unavailable",
      quota: "quota_exceeded",
      azure500: "speech_failed",
      timeout: "speech_failed",
      badResponse: "speech_failed",
    };
    if (b !== "success") assert.equal(log.errorCode, expectedCode[b]);
  },
  { numRuns: 200 },
);
