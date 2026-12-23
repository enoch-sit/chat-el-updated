// Record the microphone in the parent page and convert it to 16 kHz mono
// 16-bit PCM WAV, the format Azure short-audio STT and pronunciation
// assessment accept. Called from the Recording_Panel's record button, so
// getUserMedia and the AudioContext start with a user gesture.

import { encodeWav16kMono, WAV_SAMPLE_RATE } from "@/lib/speech/wav";

export class RecorderError extends Error {
  constructor(
    readonly code: "microphone_denied" | "speech_failed",
    message: string,
  ) {
    super(message);
    this.name = "RecorderError";
  }
}

export interface WavRecording {
  stop(): Promise<{ wav: Blob; durationSeconds: number }>;
  cancel(): void;
}

/** Same candidates as the podcast recorder (app/humanities/anti-japanese-war/podcast). */
function pickMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

type AudioContextCtor = typeof AudioContext;

export async function startWavRecording(opts: { maxSeconds: number }): Promise<WavRecording> {
  const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
  if (!media || typeof media.getUserMedia !== "function") {
    // getUserMedia only exists on secure origins (HTTPS or localhost).
    throw new RecorderError("microphone_denied", "The microphone needs HTTPS.");
  }
  if (typeof MediaRecorder === "undefined") {
    throw new RecorderError("microphone_denied", "This browser cannot record audio.");
  }
  const Ctx: AudioContextCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctx || typeof OfflineAudioContext === "undefined") {
    throw new RecorderError("speech_failed", "This browser cannot convert audio.");
  }

  let stream: MediaStream;
  try {
    stream = await media.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError" || name === "NotFoundError" || name === "NotReadableError") {
      throw new RecorderError("microphone_denied", "Microphone permission was denied.");
    }
    throw new RecorderError("speech_failed", "The microphone could not start.");
  }

  const release = () => stream.getTracks().forEach((t) => t.stop());
  const context = new Ctx();
  const closeContext = () => {
    if (context.state !== "closed") void context.close().catch(() => undefined);
  };

  let recorder: MediaRecorder;
  const mimeType = pickMimeType();
  try {
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  } catch {
    release();
    closeContext();
    throw new RecorderError("speech_failed", "The recorder could not start.");
  }
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  recorder.start(250);
  let finished = false;
  const maxSamples = Math.max(1, Math.round(opts.maxSeconds)) * WAV_SAMPLE_RATE;

  return {
    async stop() {
      if (finished) throw new RecorderError("speech_failed", "The recording already ended.");
      finished = true;
      try {
        if (recorder.state !== "inactive") {
          await new Promise<void>((resolve) => {
            recorder.onstop = () => resolve();
            recorder.stop();
          });
        }
        release();
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
        chunks.length = 0;
        const decoded = await context.decodeAudioData(await blob.arrayBuffer());
        const length = Math.max(1, Math.min(Math.ceil(decoded.duration * WAV_SAMPLE_RATE), maxSamples));
        const offline = new OfflineAudioContext(1, length, WAV_SAMPLE_RATE);
        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.connect(offline.destination);
        source.start();
        const rendered = await offline.startRendering();
        const samples = rendered.getChannelData(0).slice(0, maxSamples);
        const bytes = encodeWav16kMono(samples);
        return {
          wav: new Blob([bytes as unknown as BlobPart], { type: "audio/wav" }),
          durationSeconds: samples.length / WAV_SAMPLE_RATE,
        };
      } catch (error) {
        if (error instanceof RecorderError) throw error;
        throw new RecorderError("speech_failed", "The recording could not be converted.");
      } finally {
        release();
        closeContext();
      }
    },
    cancel() {
      if (!finished) {
        finished = true;
        try {
          if (recorder.state !== "inactive") recorder.stop();
        } catch {
          // Already stopped.
        }
      }
      chunks.length = 0;
      release();
      closeContext();
    },
  };
}
