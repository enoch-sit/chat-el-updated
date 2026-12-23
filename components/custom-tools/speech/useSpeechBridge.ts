"use client";

// The parent-page side of window.ChatElSpeech. It answers only the current
// app iframe (checked by source window), takes appId and subject from the
// Workspace (never from the iframe), records in its own panel, plays audio in
// the parent page and calls /api/speech/* with the session cookie. Results go
// back through projectSpeechResult, so the iframe only sees documented fields.
// Every error is caught here so speech can never break the Workspace.

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Locale } from "@/lib/i18n/config";
import { basePath } from "@/lib/utils";
import {
  buildSpeechApiRequest,
  mapApiError,
  parseSpeechRequestMessage,
  projectSpeechResult,
  type SpeechErrorCode,
  type SpeechRequestMessage,
} from "@/lib/speech/protocol";
import type { SubjectValue } from "@/lib/subjects";
import { HIDDEN_PANEL, type RecordingPanelState } from "@/components/custom-tools/speech/RecordingPanel";
import { RecorderError, startWavRecording, type WavRecording } from "@/components/custom-tools/speech/recorder";
import { SPEECH_ERROR_COPY } from "@/components/custom-tools/speech/speech-copy";

/** A tiny silent WAV, played synchronously to unlock audio during a user gesture. */
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";

type CaptureAction = "recognize" | "assess";

interface PendingSpeak {
  requestId: string;
  url: string | null;
}

interface PendingCapture {
  requestId: string;
  message: Extract<SpeechRequestMessage, { action: CaptureAction }>;
  maxSeconds: number;
  recording: WavRecording | null;
  deadline: ReturnType<typeof setTimeout>;
  tick: ReturnType<typeof setInterval> | null;
  autoStop: ReturnType<typeof setTimeout> | null;
  startedAt: number;
}

/** The Speech_Error_Code for a failed /api/speech response (redirect = signed out). */
async function errorFromResponse(res: Response): Promise<SpeechErrorCode> {
  let code: unknown;
  if (res.type !== "opaqueredirect") {
    try {
      code = ((await res.json()) as { code?: unknown })?.code;
    } catch {
      code = undefined;
    }
  }
  return mapApiError({ status: res.status, type: res.type, code });
}

export function useSpeechBridge(opts: {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  appId: string | null;
  subject: SubjectValue;
  locale: Locale;
  frameKey: string;
  enabled: boolean;
}): {
  panel: RecordingPanelState;
  onRecord(): void;
  onStop(): void;
  onCancel(): void;
  onPlay(): void;
} {
  const { iframeRef, appId, subject, locale, frameKey, enabled } = opts;
  const [panel, setPanel] = useState<RecordingPanelState>(HIDDEN_PANEL);
  const panelRef = useRef(panel);
  panelRef.current = panel;

  const ctxRef = useRef({ appId, subject, locale });
  ctxRef.current = { appId, subject, locale };

  /** Bumped on every reset so late async work for an old frame is dropped. */
  const generationRef = useRef(0);
  const statusRef = useRef<Promise<boolean> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speakRef = useRef<PendingSpeak | null>(null);
  const captureRef = useRef<PendingCapture | null>(null);

  // ---------------------------------------------------------------- helpers

  const reply = useCallback(
    (generation: number, requestId: string, outcome: { ok: true; result: unknown } | { ok: false; code: SpeechErrorCode }) => {
      if (generation !== generationRef.current) return;
      const target = iframeRef.current?.contentWindow;
      if (!target) return;
      const message = outcome.ok
        ? { type: "chatel-speech-result", requestId, ok: true, result: outcome.result }
        : {
            type: "chatel-speech-result",
            requestId,
            ok: false,
            error: { code: outcome.code, message: SPEECH_ERROR_COPY[ctxRef.current.locale][outcome.code] },
          };
      try {
        // "*" because the sandboxed iframe's origin is "null"; the target
        // window is fixed, so only the current app document receives it.
        target.postMessage(message, "*");
      } catch {
        // The frame went away.
      }
    },
    [iframeRef],
  );

  const getAudio = useCallback((): HTMLAudioElement => {
    if (!audioRef.current) audioRef.current = new Audio();
    return audioRef.current;
  }, []);

  const releaseSpeak = useCallback(() => {
    const current = speakRef.current;
    speakRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
      } catch {
        // ignore
      }
    }
    if (current?.url) URL.revokeObjectURL(current.url);
    return current;
  }, []);

  const clearCaptureTimers = (c: PendingCapture) => {
    clearTimeout(c.deadline);
    if (c.tick) clearInterval(c.tick);
    if (c.autoStop) clearTimeout(c.autoStop);
  };

  const releaseCapture = useCallback(() => {
    const c = captureRef.current;
    captureRef.current = null;
    if (!c) return null;
    clearCaptureTimers(c);
    try {
      c.recording?.cancel();
    } catch {
      // ignore
    }
    return c;
  }, []);

  const speechFetch = useCallback((path: string, init: RequestInit) => {
    return fetch(`${basePath}${path}`, { ...init, credentials: "include", redirect: "manual", cache: "no-store" });
  }, []);


  const getStatus = useCallback((): Promise<boolean> => {
    if (!statusRef.current) {
      const appId = ctxRef.current.appId;
      // With a saved app the server also applies its per-app speech switch.
      const path = appId ? `/api/speech/status?appId=${encodeURIComponent(appId)}` : "/api/speech/status";
      statusRef.current = speechFetch(path, { method: "GET" })
        .then(async (res) => {
          if (res.type === "opaqueredirect" || !res.ok) return false;
          const body = (await res.json()) as { available?: unknown };
          return body?.available === true;
        })
        .catch(() => {
          // A network failure is retried next time; a real answer is cached.
          statusRef.current = null;
          return false;
        });
    }
    return statusRef.current;
  }, [speechFetch]);

  // ---------------------------------------------------------------- speak

  const handleSpeak = useCallback(
    async (generation: number, message: Extract<SpeechRequestMessage, { action: "speak" }>) => {
      const previous = releaseSpeak();
      if (previous) reply(generation, previous.requestId, { ok: false, code: "cancelled" });
      setPanel((p) => (p.mode === "needs-play" ? HIDDEN_PANEL : p));
      const pending: PendingSpeak = { requestId: message.requestId, url: null };
      speakRef.current = pending;
      const audio = getAudio();
      // Unlock playback while the click's user activation is still live.
      try {
        audio.src = SILENT_WAV;
        void audio.play().catch(() => undefined);
      } catch {
        // ignore
      }
      const stillCurrent = () => generation === generationRef.current && speakRef.current === pending;

      if (!(await getStatus())) {
        if (stillCurrent()) {
          speakRef.current = null;
          reply(generation, message.requestId, { ok: false, code: "speech_unavailable" });
        }
        return;
      }
      const request = buildSpeechApiRequest(message, ctxRef.current);
      if (!request || request.path !== "/api/speech/tts") return;
      let res: Response;
      try {
        res = await speechFetch(request.path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request.json),
        });
      } catch {
        if (stillCurrent()) {
          speakRef.current = null;
          reply(generation, message.requestId, { ok: false, code: "speech_failed" });
        }
        return;
      }
      if (!stillCurrent()) return;
      if (res.type === "opaqueredirect" || !res.ok) {
        const code = await errorFromResponse(res);
        if (stillCurrent()) {
          speakRef.current = null;
          reply(generation, message.requestId, { ok: false, code });
        }
        return;
      }
      let blob: Blob;
      try {
        blob = await res.blob();
      } catch {
        if (stillCurrent()) {
          speakRef.current = null;
          reply(generation, message.requestId, { ok: false, code: "speech_failed" });
        }
        return;
      }
      if (!stillCurrent()) return;
      const url = URL.createObjectURL(blob);
      pending.url = url;
      audio.onended = () => {
        if (!stillCurrent()) return;
        releaseSpeak();
        reply(generation, message.requestId, { ok: true, result: { ok: true } });
      };
      audio.onerror = () => {
        if (!stillCurrent()) return;
        releaseSpeak();
        reply(generation, message.requestId, { ok: false, code: "speech_failed" });
      };
      audio.src = url;
      try {
        await audio.play();
      } catch (error) {
        if (!stillCurrent()) return;
        if (error instanceof Error && error.name === "NotAllowedError") {
          setPanel({ ...HIDDEN_PANEL, mode: "needs-play" });
          return;
        }
        releaseSpeak();
        reply(generation, message.requestId, { ok: false, code: "speech_failed" });
      }
    },
    [getAudio, getStatus, releaseSpeak, reply, speechFetch],
  );

  // --------------------------------------------------------------- capture

  const startCapture = useCallback(
    async (generation: number, message: Extract<SpeechRequestMessage, { action: CaptureAction }>) => {
      if (captureRef.current) {
        reply(generation, message.requestId, { ok: false, code: "validation" });
        return;
      }
      const maxSeconds = message.payload.maxSeconds;
      const deadline = setTimeout(() => {
        const c = captureRef.current;
        if (!c || c.requestId !== message.requestId) return;
        releaseCapture();
        setPanel(HIDDEN_PANEL);
        reply(generation, message.requestId, { ok: false, code: "timeout" });
      }, (maxSeconds + 30) * 1000);
      captureRef.current = {
        requestId: message.requestId,
        message,
        maxSeconds,
        recording: null,
        deadline,
        tick: null,
        autoStop: null,
        startedAt: 0,
      };
      if (!(await getStatus())) {
        const c = captureRef.current;
        if (generation !== generationRef.current || !c || c.requestId !== message.requestId) return;
        releaseCapture();
        reply(generation, message.requestId, { ok: false, code: "speech_unavailable" });
        return;
      }
      const c = captureRef.current;
      if (generation !== generationRef.current || !c || c.requestId !== message.requestId) return;
      setPanel({ mode: "ready", elapsedSeconds: 0, maxSeconds, action: message.action, message: null });
    },
    [getStatus, releaseCapture, reply],
  );

  const finishCapture = useCallback(async () => {
    const generation = generationRef.current;
    const c = captureRef.current;
    if (!c || !c.recording) return;
    if (c.tick) clearInterval(c.tick);
    if (c.autoStop) clearTimeout(c.autoStop);
    c.tick = null;
    c.autoStop = null;
    const recording = c.recording;
    c.recording = null;
    setPanel((p) => ({ ...p, mode: "processing" }));
    const stillCurrent = () => generation === generationRef.current && captureRef.current === c;
    const fail = (code: SpeechErrorCode) => {
      if (!stillCurrent()) return;
      releaseCapture();
      setPanel(HIDDEN_PANEL);
      reply(generation, c.requestId, { ok: false, code });
    };

    let wav: Blob;
    try {
      wav = (await recording.stop()).wav;
    } catch {
      fail("speech_failed");
      return;
    }
    if (!stillCurrent()) return;
    const request = buildSpeechApiRequest(c.message, ctxRef.current);
    if (!request || request.path === "/api/speech/tts") {
      fail("validation");
      return;
    }
    const form = new FormData();
    for (const [k, v] of Object.entries(request.fields)) form.append(k, v);
    form.append("audio", wav, "speech.wav");
    let res: Response;
    try {
      res = await speechFetch(request.path, { method: "POST", body: form });
    } catch {
      fail("speech_failed");
      return;
    }
    if (!stillCurrent()) return;
    if (res.type === "opaqueredirect" || !res.ok) {
      fail(await errorFromResponse(res));
      return;
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      fail("speech_failed");
      return;
    }
    if (!stillCurrent()) return;
    releaseCapture();
    setPanel(HIDDEN_PANEL);
    reply(generation, c.requestId, { ok: true, result: projectSpeechResult(c.message.action, json) });
  }, [releaseCapture, reply, speechFetch]);

  const onRecord = useCallback(() => {
    const generation = generationRef.current;
    const c = captureRef.current;
    if (!c || c.recording) return;
    setPanel((p) => ({ ...p, mode: "processing" }));
    startWavRecording({ maxSeconds: c.maxSeconds }).then(
      (recording) => {
        if (generation !== generationRef.current || captureRef.current !== c) {
          recording.cancel();
          return;
        }
        c.recording = recording;
        c.startedAt = Date.now();
        setPanel((p) => ({ ...p, mode: "recording", elapsedSeconds: 0 }));
        c.tick = setInterval(() => {
          setPanel((p) => (p.mode === "recording" ? { ...p, elapsedSeconds: (Date.now() - c.startedAt) / 1000 } : p));
        }, 250);
        c.autoStop = setTimeout(() => void finishCapture(), c.maxSeconds * 1000);
      },
      (error: unknown) => {
        if (generation !== generationRef.current || captureRef.current !== c) return;
        const code: SpeechErrorCode = error instanceof RecorderError ? error.code : "speech_failed";
        releaseCapture();
        if (code === "microphone_denied") {
          setPanel({ ...HIDDEN_PANEL, mode: "mic-denied", action: c.message.action, maxSeconds: c.maxSeconds });
        } else {
          setPanel(HIDDEN_PANEL);
        }
        reply(generation, c.requestId, { ok: false, code });
      },
    );
  }, [finishCapture, releaseCapture, reply]);

  const onStop = useCallback(() => {
    void finishCapture();
  }, [finishCapture]);

  const onCancel = useCallback(() => {
    const generation = generationRef.current;
    const c = releaseCapture();
    if (c) reply(generation, c.requestId, { ok: false, code: "cancelled" });
    if (panelRef.current.mode === "needs-play") {
      const s = releaseSpeak();
      if (s) reply(generation, s.requestId, { ok: false, code: "cancelled" });
    }
    setPanel(HIDDEN_PANEL);
  }, [releaseCapture, releaseSpeak, reply]);

  const onPlay = useCallback(() => {
    const audio = audioRef.current;
    setPanel(HIDDEN_PANEL);
    if (!audio || !speakRef.current) return;
    const generation = generationRef.current;
    const pending = speakRef.current;
    void audio.play().catch(() => {
      if (generation !== generationRef.current || speakRef.current !== pending) return;
      releaseSpeak();
      reply(generation, pending.requestId, { ok: false, code: "speech_failed" });
    });
  }, [releaseSpeak, reply]);

  // ------------------------------------------------------ message listener

  useEffect(() => {
    if (!enabled) return;
    const onMessage = (e: MessageEvent) => {
      try {
        const frame = iframeRef.current?.contentWindow;
        if (!frame || e.source !== frame) return;
        const data = e.data as { type?: unknown } | null;
        if (!data || data.type !== "chatel-speech") return;
        const generation = generationRef.current;
        const parsed = parseSpeechRequestMessage(data);
        if (!parsed.ok) {
          if (parsed.requestId !== null) reply(generation, parsed.requestId, { ok: false, code: "validation" });
          return;
        }
        const message = parsed.message;
        switch (message.action) {
          case "status":
            void getStatus().then((available) => reply(generation, message.requestId, { ok: true, result: { available } }));
            return;
          case "speak":
            void handleSpeak(generation, message).catch(() => {
              reply(generation, message.requestId, { ok: false, code: "speech_failed" });
            });
            return;
          case "stop": {
            const s = releaseSpeak();
            if (s) reply(generation, s.requestId, { ok: false, code: "cancelled" });
            setPanel((p) => (p.mode === "needs-play" ? HIDDEN_PANEL : p));
            reply(generation, message.requestId, { ok: true, result: { ok: true } });
            return;
          }
          case "recognize":
          case "assess":
            void startCapture(generation, message).catch(() => {
              releaseCapture();
              setPanel(HIDDEN_PANEL);
              reply(generation, message.requestId, { ok: false, code: "speech_failed" });
            });
            return;
        }
      } catch {
        // Never let speech break the Workspace.
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [enabled, getStatus, handleSpeak, iframeRef, releaseCapture, releaseSpeak, reply, startCapture]);

  // ----------------------------------------------------------------- reset

  useEffect(() => {
    return () => {
      // New app, iframe gone or unmount: stop everything and drop pending
      // requests without replying (the old document is gone).
      generationRef.current += 1;
      // A different app (or switch change) needs a fresh status answer.
      statusRef.current = null;
      releaseSpeak();
      releaseCapture();
      setPanel(HIDDEN_PANEL);
    };
  }, [frameKey, enabled, releaseCapture, releaseSpeak]);

  return { panel, onRecord, onStop, onCancel, onPlay };
}

