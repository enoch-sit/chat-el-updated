// Messages for speech errors and the recording panel, in the Workspace
// language. Pure, so a check can confirm every code has text.

import { defineCopy } from "@/lib/i18n/config";
import type { SpeechErrorCode } from "@/lib/speech/protocol";

export const SPEECH_ERROR_COPY = defineCopy<Record<SpeechErrorCode, string>>({
  "zh-Hant": {
    speech_unavailable: "這裏暫時未能使用語音功能。",
    unauthorized: "登入已過期，請重新登入後再試。",
    forbidden: "你沒有權限在這個應用使用語音功能。",
    validation: "語音請求的內容無效，請再試。",
    too_large: "內容或錄音太長，請縮短後再試。",
    rate_limited: "使用太頻密，請稍等一會再試。",
    quota_exceeded: "本月語音用量已達上限。",
    speech_failed: "語音服務暫時出錯，請再試。",
    microphone_denied: "未能使用麥克風。請允許瀏覽器使用麥克風（需要 HTTPS）。",
    cancelled: "已取消。",
    timeout: "等候太久，已停止。請再試。",
  },
  en: {
    speech_unavailable: "Speech is not available here right now.",
    unauthorized: "Your sign-in has expired. Sign in again and retry.",
    forbidden: "You cannot use speech in this app.",
    validation: "The speech request was not valid. Please try again.",
    too_large: "The text or recording is too long. Make it shorter and retry.",
    rate_limited: "Too many speech requests. Wait a moment and retry.",
    quota_exceeded: "This month's speech allowance has been used up.",
    speech_failed: "The speech service had a problem. Please try again.",
    microphone_denied: "The microphone could not be used. Allow microphone access (HTTPS is required).",
    cancelled: "Cancelled.",
    timeout: "This took too long and was stopped. Please try again.",
  },
});

export const SPEECH_PANEL_COPY = defineCopy({
  "zh-Hant": {
    region: "語音錄音",
    readyHint: "按「錄音」開始",
    record: "錄音",
    stop: "停止",
    cancel: "取消",
    close: "關閉",
    recording: "錄音中",
    processing: "正在處理錄音…",
    seconds: "秒",
    needsPlay: "瀏覽器阻擋了自動播放，請按「播放」。",
    play: "播放",
    micDeniedTitle: "未能使用麥克風",
    micDeniedHelp:
      "請在瀏覽器網址列旁的權限設定允許此網站使用麥克風；iPad 請到「設定 > Safari > 麥克風」選擇「允許」。網站必須使用 HTTPS。",
    assessTitle: "發音評估",
    recognizeTitle: "語音辨識",
    starterChip: "語音練習範例",
  },
  en: {
    region: "Speech recording",
    readyHint: "Press Record to start",
    record: "Record",
    stop: "Stop",
    cancel: "Cancel",
    close: "Close",
    recording: "Recording",
    processing: "Processing the recording…",
    seconds: "s",
    needsPlay: "The browser blocked audio playback. Press Play.",
    play: "Play",
    micDeniedTitle: "Microphone not available",
    micDeniedHelp:
      "Allow this site to use the microphone from the permission icon in the address bar. On iPad, go to Settings > Safari > Microphone and choose Allow. The site must use HTTPS.",
    assessTitle: "Pronunciation check",
    recognizeTitle: "Speech recognition",
    starterChip: "Speech practice example",
  },
});
