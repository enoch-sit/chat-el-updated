// Feature: azure-speech-teacher-apps, Property 19: Missing-app and unreadable-app responses are identical
import assert from "node:assert/strict";
import fc from "fast-check";
import { handleSpeechPronunciation, handleSpeechRecognize, handleSpeechTts } from "@/lib/speech/handlers";
import { mapApiError } from "@/lib/speech/protocol";
import { audioRequest, makeFakeDeps, MISSING_APP, PRIVATE_APP, ttsRequest, VIEWERS } from "./fakes";
import { propAsync } from "./harness";

async function call(route: "tts" | "recognize" | "pronunciation", appId: string, viewerKey: keyof typeof VIEWERS) {
  const { deps, spies } = makeFakeDeps({ viewer: VIEWERS[viewerKey] });
  const res =
    route === "tts"
      ? await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", appId }), deps)
      : route === "recognize"
        ? await handleSpeechRecognize(audioRequest("recognize", { locale: "en-US", appId }), deps)
        : await handleSpeechPronunciation(audioRequest("pronunciation", { locale: "en-US", referenceText: "hi", appId }), deps);
  return { res, spies };
}

propAsync(
  "P19 missing and unreadable app ids give byte-identical 404s",
  fc.record({
    route: fc.constantFrom("tts", "recognize", "pronunciation" as const),
    viewer: fc.constantFrom("studentOther", "teacherClosed", "student" as const),
    missing: fc.oneof(fc.constant(MISSING_APP), fc.constant("not-an-id"), fc.string({ maxLength: 30 }).filter((s) => s !== PRIVATE_APP && s !== "")),
  }),
  async ({ route, viewer, missing }) => {
    const a = await call(route, missing, viewer);
    const b = await call(route, PRIVATE_APP, viewer); // exists, but these viewers cannot read it
    assert.equal(a.res.status, 404);
    assert.equal(b.res.status, 404);
    assert.equal(a.res.headers.get("content-type"), b.res.headers.get("content-type"));
    const ba = new Uint8Array(await a.res.arrayBuffer());
    const bb = new Uint8Array(await b.res.arrayBuffer());
    assert.deepEqual(ba, bb);
    assert.equal(new TextDecoder().decode(ba), JSON.stringify({ error: "Not found", code: "not_found" }));
    for (const s of [a.spies, b.spies]) {
      assert.equal(s.quotaCalls.length, 0);
      assert.equal(s.clientCalls.length, 0);
      assert.equal(s.recorded.length, 0);
    }
    assert.equal(mapApiError({ status: 404, code: "not_found" }), "forbidden");
  },
);
