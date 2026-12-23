// Feature: azure-speech-teacher-apps, Property 10: The key never leaks
import assert from "node:assert/strict";
import fc from "fast-check";
import { createSpeechClient } from "@/lib/speech/azure-client";
import { parseSpeechEnv } from "@/lib/speech/env";
import {
  handleSpeechPronunciation,
  handleSpeechRecognize,
  handleSpeechStatus,
  handleSpeechTts,
} from "@/lib/speech/handlers";
import { audioRequest, makeFakeDeps, SHARED_APP, ttsRequest, wavBytes } from "./fakes";
import { propAsync } from "./harness";

type Behavior = { kind: "ok" } | { kind: "status"; status: number } | { kind: "throw" } | { kind: "timeout" };

const behaviorArb: fc.Arbitrary<Behavior> = fc.oneof(
  fc.constant({ kind: "ok" as const }),
  fc.integer({ min: 400, max: 599 }).map((status) => ({ kind: "status" as const, status })),
  fc.constant({ kind: "throw" as const }),
  fc.constant({ kind: "timeout" as const }),
);
const requestArb = fc.constantFrom("status", "tts", "tts-bad", "recognize", "pronunciation", "recognize-bad");

propAsync(
  "P10 no response or log carries the key or a header sent to Azure",
  fc.tuple(fc.array(fc.tuple(requestArb, behaviorArb), { minLength: 1, maxLength: 4 }), fc.string({ unit: fc.constantFrom(..."0123456789abcdef".split("")), minLength: 32, maxLength: 32 })),
  async ([steps, key]) => {
    const sentHeaders: string[] = [];
    const logs: string[] = [];
    const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info };
    const spy = (...args: unknown[]) => logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    console.log = console.warn = console.error = console.info = spy;
    try {
      for (const [kind, behavior] of steps) {
        const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
          const h = new Headers(init?.headers);
          // The secret-bearing headers: the key and the reference-text header.
          for (const name of ["Ocp-Apim-Subscription-Key", "Pronunciation-Assessment"]) {
            const v = h.get(name);
            if (v) sentHeaders.push(v);
          }
          const echo = `key=${key} headers=${JSON.stringify([...h.entries()])}`;
          if (behavior.kind === "throw") throw new Error(echo);
          if (behavior.kind === "timeout") throw new DOMException(echo, "TimeoutError");
          if (behavior.kind === "status") return new Response(echo, { status: behavior.status });
          if (String(_u).includes("tts")) return new Response(new Uint8Array([1, 2]));
          return Response.json({ RecognitionStatus: "Success", DisplayText: "ok", NBest: [{}] });
        }) as typeof fetch;
        const config = parseSpeechEnv({ AZURE_SPEECH_KEY: key, AZURE_SPEECH_REGION: "eastasia" }, () => {});
        const { deps } = makeFakeDeps({ config });
        deps.client = createSpeechClient(config, fetchImpl);
        let res: Response;
        switch (kind) {
          case "status":
            res = await handleSpeechStatus(new Request("http://x/"), deps);
            break;
          case "tts":
            res = await handleSpeechTts(ttsRequest({ text: "hi", locale: "en-US", appId: SHARED_APP }), deps);
            break;
          case "tts-bad":
            res = await handleSpeechTts(ttsRequest({ text: "hi", locale: "xx", ssml: key }), deps);
            break;
          case "recognize":
            res = await handleSpeechRecognize(audioRequest("recognize", { locale: "en-US", subject: "english" }, wavBytes(1)), deps);
            break;
          case "recognize-bad":
            res = await handleSpeechRecognize(audioRequest("recognize", { locale: "en-US", subject: "english" }, new Uint8Array(10)), deps);
            break;
          default:
            res = await handleSpeechPronunciation(
              audioRequest("pronunciation", { locale: "en-US", referenceText: "hi", subject: "english" }, wavBytes(1)),
              deps,
            );
        }
        const text = new TextDecoder().decode(await res.arrayBuffer());
        const headerText = JSON.stringify([...res.headers.entries()]);
        assert.ok(!text.includes(key) && !headerText.includes(key));
        for (const v of sentHeaders) {
          if (v.length >= 8) assert.ok(!text.includes(v) && !headerText.includes(v), "header value leaked");
        }
        if (behavior.kind !== "ok" && ["tts", "recognize", "pronunciation"].includes(kind)) {
          assert.ok(res.status === 502 || res.status === 504);
          assert.ok(text.includes("speech_failed") && text.includes("Speech service error"));
        }
      }
      for (const line of logs) assert.ok(!line.includes(key), "key in logs");
    } finally {
      Object.assign(console, orig);
    }
  },
);
