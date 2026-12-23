// What app authors (the AI generator, MCP clients, CLI users) are told about
// window.ChatElLog. Pure. Limits and the event pattern come from the
// validator's constants, so the text cannot drift from the rules.

import { CUSTOM_LOG_LIMITS } from "@/lib/app-logs/custom-log-validate";
import { LOG_RESULT_CODES } from "@/lib/app-logs/types";

const KB = CUSTOM_LOG_LIMITS.dataMaxBytes / 1024;

/** Appended to every subject's generator prompt after the speech section. */
export const LOG_PROMPT_SECTION = `記錄功能（只在老師要求記錄學生表現、完成步驟或除錯資料時使用）：
這個應用在平台內運行時，window.ChatElLog 已經存在，不需要也不可以加入任何 <script> 去載入它。
可用方法（全部回傳 Promise，永不 reject）：
- ChatElLog.isAvailable() → true / false。只有已保存並開啟了記錄的應用才會是 true。
- ChatElLog.log(event, data?, level?)、info(event, data?)、warn(event, data?)、error(event, data?) → { ok: true } 或 { ok: false, code }。
level 只可用 "info"、"warn"、"error"（log 不填則為 "info"）。
event 只可用英文字母、數字及 _ . : -，以字母或數字開頭，最多 ${CUSTOM_LOG_LIMITS.maxKeyLength} 字，例如 "quiz.completed"。
data 必須是可轉成 JSON 的簡單資料（物件、陣列、字串、數字、true/false、null），轉成 JSON 後最多 ${KB} KB，最多 ${CUSTOM_LOG_LIMITS.maxDepth} 層。
code 可能是 ${LOG_RESULT_CODES.join("、")}；記錄失敗時應用要照常運作，不要向學生顯示錯誤。
草稿（未保存的應用）不會儲存記錄。
只記錄需要的資料，例如分數、完成的步驟、作答次數；不要記錄密碼、個人資料（姓名、電話、地址等自由輸入文字）或完整的語音轉錄文字。`;

/** Appended to the MCP create_html_app and generate_html_app descriptions. */
export const LOG_MCP_NOTE =
  "In the chat-el workspace, window.ChatElLog is also available (isAvailable, log, info, warn, error) to record app events for the teacher; events are stored only for saved apps.";

/** The "Logging in apps" block of the CLI help. */
export const LOG_CLI_NOTE = `  In the chat-el workspace an app can also record events for its teacher with
  window.ChatElLog: isAvailable(), log(event, data?, level?), info(event, data?),
  warn(event, data?), error(event, data?). Every call resolves { ok: true } or
  { ok: false, code } and never throws. event: letters, digits and _ . : - (max 64);
  data: JSON, at most ${KB} KB and ${CUSTOM_LOG_LIMITS.maxDepth} levels. Only saved apps with logging on store events.
  Log scores and completed steps, never passwords, personal details or transcripts.`;
