"use client";

// The parent-page panel for ChatElSpeech.recognize / assess (and blocked
// autoplay). Recording only starts when the user presses Record here, so app
// HTML can never record anyone silently.

import { Loader2, Mic, Play, Square, X } from "lucide-react";
import type { Locale } from "@/lib/i18n/config";
import { SPEECH_PANEL_COPY } from "@/components/custom-tools/speech/speech-copy";

export type PanelMode = "hidden" | "ready" | "recording" | "processing" | "needs-play" | "mic-denied";

export interface RecordingPanelState {
  mode: PanelMode;
  elapsedSeconds: number;
  maxSeconds: number;
  action: "recognize" | "assess" | null;
  message: string | null;
}

export const HIDDEN_PANEL: RecordingPanelState = {
  mode: "hidden",
  elapsedSeconds: 0,
  maxSeconds: 15,
  action: null,
  message: null,
};

const BUTTON =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[6px] px-4 text-sm font-semibold transition-colors disabled:opacity-50";

export function RecordingPanel({
  state,
  locale,
  fullscreen,
  onRecord,
  onStop,
  onCancel,
  onPlay,
}: {
  state: RecordingPanelState;
  locale: Locale;
  fullscreen: boolean;
  onRecord(): void;
  onStop(): void;
  onCancel(): void;
  onPlay(): void;
}) {
  if (state.mode === "hidden") return null;
  const copy = SPEECH_PANEL_COPY[locale];
  const title =
    state.action === "assess" ? copy.assessTitle : state.action === "recognize" ? copy.recognizeTitle : copy.region;
  const elapsed = Math.min(state.elapsedSeconds, state.maxSeconds).toFixed(1);

  return (
    <div
      role="region"
      aria-label={copy.region}
      className={
        fullscreen
          ? "fixed inset-x-0 bottom-4 z-[2147483647] flex justify-center px-3"
          : "absolute inset-x-0 bottom-3 z-10 flex justify-center px-3"
      }
    >
      <div className="flex w-full max-w-md flex-col gap-3 rounded-[10px] border border-[#d8d8d8] bg-white/95 p-4 text-[#080808] shadow-[0px_13px_24px_rgba(0,0,0,0.18)] backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold">{title}</p>
          {(state.mode === "ready" || state.mode === "recording") && (
            <p className="text-sm tabular-nums text-[#5a5a5a]" aria-live="polite">
              {state.mode === "recording" && (
                <span className="mr-1.5 inline-block size-2.5 animate-pulse rounded-full bg-red-600 align-middle" />
              )}
              {state.mode === "recording" ? elapsed : "0"} / {state.maxSeconds} {copy.seconds}
            </p>
          )}
        </div>

        {state.mode === "ready" && (
          <>
            <p className="text-sm text-[#5a5a5a]">{copy.readyHint}</p>
            <div className="flex gap-2">
              <button type="button" onClick={onRecord} className={`${BUTTON} bg-red-600 text-white hover:bg-red-700`}>
                <Mic className="size-4" />
                {copy.record}
              </button>
              <button type="button" onClick={onCancel} className={`${BUTTON} border border-[#d8d8d8] bg-white hover:bg-muted`}>
                {copy.cancel}
              </button>
            </div>
          </>
        )}

        {state.mode === "recording" && (
          <div className="flex gap-2">
            <button type="button" onClick={onStop} className={`${BUTTON} bg-[#080808] text-white hover:bg-[#333]`}>
              <Square className="size-4" />
              {copy.stop}
            </button>
            <button type="button" onClick={onCancel} className={`${BUTTON} border border-[#d8d8d8] bg-white hover:bg-muted`}>
              {copy.cancel}
            </button>
          </div>
        )}

        {state.mode === "processing" && (
          <p className="flex items-center gap-2 text-sm text-[#5a5a5a]" aria-live="polite">
            <Loader2 className="size-4 animate-spin" />
            {copy.processing}
          </p>
        )}

        {state.mode === "needs-play" && (
          <>
            <p className="text-sm text-[#5a5a5a]">{copy.needsPlay}</p>
            <div className="flex gap-2">
              <button type="button" onClick={onPlay} className={`${BUTTON} bg-[#ea580c] text-white hover:bg-[#c2410c]`}>
                <Play className="size-4" />
                {copy.play}
              </button>
              <button type="button" onClick={onCancel} className={`${BUTTON} border border-[#d8d8d8] bg-white hover:bg-muted`}>
                {copy.cancel}
              </button>
            </div>
          </>
        )}

        {state.mode === "mic-denied" && (
          <>
            <p className="text-sm font-medium text-destructive">{copy.micDeniedTitle}</p>
            <p className="text-sm text-[#5a5a5a]">{state.message ?? copy.micDeniedHelp}</p>
            <div className="flex gap-2">
              <button type="button" onClick={onCancel} className={`${BUTTON} border border-[#d8d8d8] bg-white hover:bg-muted`}>
                <X className="size-4" />
                {copy.close}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
