// Unit checks for lib/speech/azure-client.ts with a capturing fake fetch.
import assert from "node:assert/strict";
import { createSpeechClient, SpeechClientError } from "@/lib/speech/azure-client";
import { parseSpeechEnv } from "@/lib/speech/env";
import { decodePronunciationHeader } from "@/lib/speech/pa-header";
import { wavBytes } from "./fakes";
import { check, fakeKey } from "./harness";

interface Captured {
  url: string;
  headers: Headers;
  body: unknown;
}

function capture(response: () => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers), body: init?.body });
    return response();
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const config = (key: string) => parseSpeechEnv({ AZURE_SPEECH_KEY: key, AZURE_SPEECH_REGION: "eastasia" }, () => {});

check("tts request: URL and headers", async () => {
  const key = fakeKey();
  const { calls, fetchImpl } = capture(() => new Response(new Uint8Array([1, 2, 3])));
  const out = await createSpeechClient(config(key), fetchImpl).synthesize({ ssml: "<speak/>", locale: "en-US" });
  assert.equal(out.byteLength, 3);
  const c = calls[0]!;
  assert.equal(c.url, "https://eastasia.tts.speech.microsoft.com/cognitiveservices/v1");
  assert.equal(c.headers.get("Ocp-Apim-Subscription-Key"), key);
  assert.equal(c.headers.get("Content-Type"), "application/ssml+xml");
  assert.equal(c.headers.get("X-Microsoft-OutputFormat"), "audio-24khz-48kbitrate-mono-mp3");
  assert.equal(c.headers.get("User-Agent"), "chat-el-speech");
  assert.equal(c.body, "<speak/>");
});

check("recognize and pronunciation requests: URL, query and headers", async () => {
  const key = fakeKey();
  const { calls, fetchImpl } = capture(() => Response.json({ RecognitionStatus: "Success" }));
  const client = createSpeechClient(config(key), fetchImpl);
  const wav = wavBytes(1);
  await client.recognize({ wav, locale: "zh-HK" });
  await client.assess({ wav, locale: "en-US", referenceText: "Good morning." });
  const [r, p] = calls;
  assert.equal(
    r!.url,
    "https://eastasia.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=zh-HK&format=detailed&profanity=masked",
  );
  assert.equal(r!.headers.get("Content-Type"), "audio/wav; codecs=audio/pcm; samplerate=16000");
  assert.equal(r!.headers.get("Ocp-Apim-Subscription-Key"), key);
  assert.equal(r!.headers.get("Pronunciation-Assessment"), null);
  assert.ok(p!.url.includes("language=en-US"));
  assert.deepEqual(decodePronunciationHeader(p!.headers.get("Pronunciation-Assessment")!), {
    ReferenceText: "Good morning.",
    GradingSystem: "HundredMark",
    Granularity: "Word",
    Dimension: "Comprehensive",
    EnableMiscue: true,
  });
});

check("timeout gives status timeout", async () => {
  const fetchImpl = ((_u: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    })) as typeof fetch;
  const client = createSpeechClient(config(fakeKey()), fetchImpl, { timeoutMs: 50 });
  await assert.rejects(client.synthesize({ ssml: "<speak/>", locale: "en-US" }), (e: unknown) => {
    assert.ok(e instanceof SpeechClientError);
    assert.equal(e.status, "timeout");
    return true;
  });
});

check("errors carry neither the key nor the Azure body", async () => {
  const key = fakeKey();
  const body = `bad key ${key} secret-azure-body`;
  const { fetchImpl } = capture(() => new Response(body, { status: 401 }));
  const client = createSpeechClient(config(key), fetchImpl);
  for (const run of [
    () => client.synthesize({ ssml: "<speak/>", locale: "en-US" }),
    () => client.recognize({ wav: wavBytes(1), locale: "en-US" }),
  ]) {
    await assert.rejects(run(), (e: unknown) => {
      assert.ok(e instanceof SpeechClientError);
      assert.equal(e.status, 401);
      for (const s of [e.message, String(e), JSON.stringify(e), e.stack ?? ""]) {
        assert.ok(!s.includes(key));
        assert.ok(!s.includes("secret-azure-body"));
      }
      return true;
    });
  }
  const thrower = (async () => {
    throw new Error(`network down ${key}`);
  }) as typeof fetch;
  await assert.rejects(createSpeechClient(config(key), thrower).synthesize({ ssml: "x", locale: "en-US" }), (e: unknown) => {
    assert.ok(e instanceof SpeechClientError && e.status === "network" && !String(e).includes(key));
    return true;
  });
});
