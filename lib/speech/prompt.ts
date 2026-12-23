// Speech text for app generation, the English starter prompt and the MCP tool
// descriptions. Built from catalog.ts so locale and voice lists cannot drift.
// Pure and client-safe.

import { CURATED_VOICES, PRONUNCIATION_LOCALES, SPEECH_LIMITS, SPEECH_LOCALES } from "./catalog";
import { SPEECH_ERROR_CODES } from "./protocol";

const LOCALE_NAMES: Record<string, string> = { "en-US": "英語", "zh-HK": "粵語", "zh-CN": "普通話" };

const localeList = SPEECH_LOCALES.map((l) => `"${l}"（${LOCALE_NAMES[l]}）`).join("、");
const voiceList = SPEECH_LOCALES.map((l) => `${l}：${CURATED_VOICES[l].map((v) => v.name).join("、")}`).join("；");
const paLocales = PRONUNCIATION_LOCALES.map((l) => `"${l}"`).join("、");

export const SPEECH_PROMPT_SECTION = `語音功能（只在老師要求朗讀、聆聽、說話、錄音、發音練習等語音活動時使用）：
這個應用在平台內運行時，window.ChatElSpeech 已經存在，不需要也不可以加入任何 <script> 去載入它。
可用方法（全部回傳 Promise，除了 stop）：
- ChatElSpeech.isAvailable() → true / false。顯示任何語音按鈕前必須先呼叫；若為 false，隱藏語音按鈕並顯示一句易明的說明（例如「這裏暫時未能使用語音功能」），其餘功能照常運作。
- ChatElSpeech.speak({ text, locale, voice?, rate? }) → 播放完畢後 resolve。text 最多 ${SPEECH_LIMITS.ttsMaxChars} 字。rate 可用 "slow"、"normal"、"fast"。
- ChatElSpeech.stop() → 停止目前的朗讀。
- ChatElSpeech.recognize({ locale, maxSeconds? }) → { text, durationSeconds, noMatch? }。平台會顯示錄音面板，由學生按「錄音」和「停止」。
- ChatElSpeech.assess({ referenceText, locale: "en-US", maxSeconds? }) → { recognizedText, accuracyScore, fluencyScore, completenessScore, pronunciationScore, words: [{ word, accuracyScore, errorType }], durationSeconds, noMatch? }。分數為 0–100；errorType 為 None、Omission、Insertion、Mispronunciation。referenceText 最多 ${SPEECH_LIMITS.referenceTextMaxChars} 字。
locale 只可用 ${localeList}。發音評估 assess 目前只支援 ${paLocales}。
可選 voice：${voiceList}。不填則用第一個。
maxSeconds 為 ${SPEECH_LIMITS.recordMinSeconds}–${SPEECH_LIMITS.recordMaxSeconds}，預設 ${SPEECH_LIMITS.recordDefaultSeconds}；每次錄音最長 ${SPEECH_LIMITS.audioMaxSeconds} 秒，所以每句練習要短。
錯誤時 Promise 會 reject 一個 { code, message }。code 可能是：${SPEECH_ERROR_CODES.join("、")}。每一種都要在介面上用應用的介面語言顯示易明的提示（cancelled 可以安靜地回到原狀），並讓學生可以再試。
同一時間只可以有一個 recognize 或 assess 在進行；等上一個完成才可再呼叫。
嚴禁：直接連線 Azure 或任何 microsoft.com / cognitive 服務網址；用 fetch 呼叫 /api/speech；使用 navigator.mediaDevices.getUserMedia、MediaRecorder、speechSynthesis、SpeechRecognition / webkitSpeechRecognition；在 HTML 內寫入任何金鑰或 token。`;

export const SPEECH_STARTER_PROMPT_EN =
  "Build an English read-aloud and pronunciation practice app. Show a list of 5 short practice sentences " +
  "for primary pupils (for example 'I like to play football with my friends.'). For each sentence: a Listen button " +
  "that calls ChatElSpeech.speak with locale en-US (and a Slow option using rate 'slow'), and a Record button that " +
  "calls ChatElSpeech.assess with the sentence as referenceText, locale en-US and maxSeconds 10. After assessing, show " +
  "the accuracy, fluency, completeness and overall pronunciation scores as bars, and colour each word by its accuracy " +
  "score and errorType. Call ChatElSpeech.isAvailable() first and show a friendly message if speech is not available. " +
  "Let the teacher edit the sentence list at the top of the script.";

/** Appended to the MCP create_html_app / update_html_app descriptions. */
export const SPEECH_MCP_CREATE_NOTE =
  "When the app runs in the chat-el workspace, window.ChatElSpeech is available (isAvailable, speak, stop, " +
  "recognize, assess) for text-to-speech, speech recognition and English pronunciation scoring. Do not add a " +
  "script tag for it.";

/** Appended to the MCP generate_html_app description. */
export const SPEECH_MCP_GENERATE_NOTE =
  "Generated apps can use speech (read aloud, listen, English pronunciation scores) through window.ChatElSpeech. " +
  "Example prompt: 'An English read-aloud app with 5 sentences that plays each one and scores my pronunciation.'";

/** How an app reaches pupils, for the MCP share description and the CLI help. */
export const SPEECH_SHARE_NOTE =
  "Sharing is how an app is deployed to pupils: once shared with their classes they open it under 老師自訂工具, " +
  "and speech works for them too.";
