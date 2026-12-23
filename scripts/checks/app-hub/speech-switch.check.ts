// Feature: teacher-app-hub-logs-share, Property 12: Per-app speech switch
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  handleSpeechPronunciation,
  handleSpeechRecognize,
  handleSpeechStatus,
  handleSpeechTts,
} from "@/lib/speech/handlers";
import { propAsync } from "../speech/harness";
import { audioRequest, bodyJson, makeFakeDeps, VIEWERS, ttsRequest, type FakeApp } from "../speech/fakes";

const APP = "e00000000000000000000077";
type Route = "tts" | "recognize" | "pronunciation" | "status";

function store(shared: boolean, speechEnabled: boolean): Record<string, FakeApp> {
  return {
    [APP]: {
      subject: "english",
      userId: VIEWERS.teacher!.userId,
      authorSchoolId: VIEWERS.teacher!.schoolId,
      sharedWithStudents: shared,
      sharedClassIds: shared ? [...VIEWERS.student!.classIds] : [],
      speechEnabled,
    },
  };
}

function request(route: Route, withApp: boolean): Request {
  const target: Record<string, string> = withApp ? { appId: APP } : { subject: "english" };
  if (route === "tts") return ttsRequest({ text: "Good morning", locale: "en-US", ...target });
  if (route === "status") return new Request(`http://localhost/api/speech/status${withApp ? `?appId=${APP}` : ""}`);
  const fields: Record<string, string> = { locale: "en-US", ...target };
  if (route === "pronunciation") fields.referenceText = "Good morning";
  return audioRequest(route, fields);
}

const handlers = {
  tts: handleSpeechTts,
  recognize: handleSpeechRecognize,
  pronunciation: handleSpeechPronunciation,
  status: handleSpeechStatus,
};

propAsync(
  "switch off denies only non-editors with an app id; everything else is unchanged",
  fc.record({
    viewer: fc.constantFrom("admin", "teacher", "student", "studentOther", "teacherClosed"),
    shared: fc.boolean(),
    speechEnabled: fc.boolean(),
    route: fc.constantFrom<Route>("tts", "recognize", "pronunciation", "status"),
    withApp: fc.boolean(),
  }),
  async ({ viewer, shared, speechEnabled, route, withApp }) => {
    const v = VIEWERS[viewer]!;
    const run = async (enabled: boolean) => {
      const { deps, spies } = makeFakeDeps({ viewer: v, store: store(shared, enabled) });
      const res = await handlers[route](request(route, withApp), deps);
      return { res, body: res.headers.get("content-type")?.includes("json") ? await bodyJson(res) : null, spies };
    };
    const actual = await run(speechEnabled);
    const reference = await run(true);
    const ownerOrAdmin = viewer === "admin" || viewer === "teacher";
    const readable = ownerOrAdmin || (viewer === "student" && shared);
    const switchedOff = withApp && readable && !speechEnabled && !ownerOrAdmin;
    if (switchedOff && route === "status") {
      assert.equal(actual.res.status, 200);
      assert.equal(actual.body?.available, false);
    } else if (switchedOff) {
      assert.equal(actual.res.status, 403);
      assert.equal(actual.body?.code, "speech_unavailable");
      assert.equal(actual.spies.quotaCalls.length, 0);
      assert.equal(actual.spies.clientCalls.length, 0);
    } else {
      assert.equal(actual.res.status, reference.res.status);
      assert.equal(actual.spies.clientCalls.length, reference.spies.clientCalls.length);
      if (route === "status" && actual.res.status === 200) assert.equal(actual.body?.available, reference.body?.available);
    }
  },
);
