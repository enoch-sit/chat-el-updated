// Azure Speech REST client. Takes the config and a fetch, so checks can drive
// it with a fake fetch and a fake key; it only gets a real key through
// lib/speech/config.ts. The key goes in the Ocp-Apim-Subscription-Key header
// from the server; no token is ever issued.

import { SPEECH_LIMITS, type SpeechLocale } from "@/lib/speech/catalog";
import type { SpeechConfig } from "@/lib/speech/env";
import { buildPronunciationHeader } from "@/lib/speech/pa-header";

export type SpeechClientOperation = "tts" | "recognize" | "pronunciation";

export class SpeechClientError extends Error {
  constructor(
    readonly operation: SpeechClientOperation,
    readonly status: number | "timeout" | "network" | "bad_response",
    readonly locale: SpeechLocale,
  ) {
    // No Azure body and no headers in the message.
    super(`speech ${operation} failed`);
    this.name = "SpeechClientError";
  }
}

export interface SpeechClient {
  synthesize(i: { ssml: string; locale: SpeechLocale }): Promise<ArrayBuffer>;
  /** Raw Azure JSON. */
  recognize(i: { wav: Uint8Array; locale: SpeechLocale }): Promise<unknown>;
  assess(i: { wav: Uint8Array; locale: SpeechLocale; referenceText: string }): Promise<unknown>;
}

const WAV_CONTENT_TYPE = "audio/wav; codecs=audio/pcm; samplerate=16000";

export function createSpeechClient(
  config: SpeechConfig,
  fetchImpl: typeof fetch,
  opts: { timeoutMs?: number } = {},
): SpeechClient {
  const timeoutMs = opts.timeoutMs ?? SPEECH_LIMITS.azureTimeoutMs;

  async function call(
    operation: SpeechClientOperation,
    locale: SpeechLocale,
    url: string,
    headers: Record<string, string>,
    body: BodyInit,
  ): Promise<Response> {
    if (!config.available || !config.key) throw new SpeechClientError(operation, "network", locale);
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "Ocp-Apim-Subscription-Key": config.key, "User-Agent": "chat-el-speech", ...headers },
        body,
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      throw new SpeechClientError(operation, name === "TimeoutError" || name === "AbortError" ? "timeout" : "network", locale);
    }
    if (!res.ok) {
      // Read and discard: never logged or returned.
      await res.arrayBuffer().catch(() => undefined);
      throw new SpeechClientError(operation, res.status, locale);
    }
    return res;
  }

  async function json(operation: SpeechClientOperation, locale: SpeechLocale, res: Response): Promise<unknown> {
    try {
      return await res.json();
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      throw new SpeechClientError(operation, name === "TimeoutError" || name === "AbortError" ? "timeout" : "bad_response", locale);
    }
  }

  const sttUrl = (locale: SpeechLocale) =>
    `${config.sttEndpoint}?language=${encodeURIComponent(locale)}&format=detailed&profanity=masked`;

  const audioBody = (wav: Uint8Array): BodyInit => wav as unknown as BodyInit;

  return {
    async synthesize({ ssml, locale }) {
      const res = await call("tts", locale, config.ttsEndpoint ?? "", {
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
      }, ssml);
      try {
        return await res.arrayBuffer();
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        throw new SpeechClientError("tts", name === "TimeoutError" || name === "AbortError" ? "timeout" : "network", locale);
      }
    },
    async recognize({ wav, locale }) {
      const res = await call("recognize", locale, sttUrl(locale), {
        "Content-Type": WAV_CONTENT_TYPE,
        Accept: "application/json",
      }, audioBody(wav));
      return json("recognize", locale, res);
    },
    async assess({ wav, locale, referenceText }) {
      const res = await call("pronunciation", locale, sttUrl(locale), {
        "Content-Type": WAV_CONTENT_TYPE,
        Accept: "application/json",
        "Pronunciation-Assessment": buildPronunciationHeader(referenceText),
      }, audioBody(wav));
      return json("pronunciation", locale, res);
    },
  };
}
