// window.ChatElLog inside a 老師自訂工具 app iframe.
//
// Like window.ChatElSpeech (components/custom-tools/speech/speech-shim.ts),
// the shim only posts messages to the parent Workspace
// (components/custom-tools/log/useLogBridge.ts), which validates the event,
// attaches the open app's id and calls POST /api/custom-tools/[id]/logs with
// the session cookie. The shim never touches the network. Every method
// returns a Promise that resolves; logging can never break an app. ES5 so it
// runs in every browser the apps target. Saved HTML is never modified.

export const LOG_SHIM_MARKER = "data-chatel-log";

const SHIM_JS = `(function () {
  if (window.ChatElLog) return;
  var pending = {}, seq = 0, inFrame = false;
  try { inFrame = window.parent && window.parent !== window; } catch (e) { inFrame = false; }
  var CODES = { logging_unavailable: 1, draft: 1, validation: 1, too_large: 1, rate_limited: 1, failed: 1, timeout: 1 };
  function newId() { seq += 1; return "l" + seq + "-" + Math.random().toString(36).slice(2, 10); }
  function send(action, payload, onResult, onFail) {
    return new Promise(function (resolve) {
      if (!inFrame) { resolve(onFail("logging_unavailable")); return; }
      var id = newId();
      var timer = setTimeout(function () { delete pending[id]; resolve(onFail("timeout")); }, 10000);
      pending[id] = { resolve: resolve, timer: timer, onResult: onResult, onFail: onFail };
      try {
        window.parent.postMessage({ type: "chatel-log", requestId: id, action: action, payload: payload }, "*");
      } catch (e) {
        clearTimeout(timer); delete pending[id]; resolve(onFail("validation"));
      }
    });
  }
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || d.type !== "chatel-log-result" || typeof d.requestId !== "string") return;
    if (!Object.prototype.hasOwnProperty.call(pending, d.requestId)) return;
    var p = pending[d.requestId]; delete pending[d.requestId]; clearTimeout(p.timer);
    var out;
    try {
      if (d.ok === true) out = p.onResult(d.result);
      else out = p.onFail(d.error && typeof d.error.code === "string" && CODES.hasOwnProperty(d.error.code) ? d.error.code : "failed");
    } catch (err) { out = p.onFail("failed"); }
    p.resolve(out);
  });
  function okResult() { return { ok: true }; }
  function failResult(code) { return { ok: false, code: code }; }
  function log(event, data, level) {
    var lv = level === undefined || level === null ? "info" : level;
    return send("log", { level: lv, event: event, data: data === undefined ? null : data }, okResult, failResult);
  }
  window.ChatElLog = Object.freeze({
    isAvailable: function () {
      return send("status", {}, function (r) { return !!(r && r.available === true); }, function () { return false; });
    },
    log: function (event, data, level) { return log(event, data, level); },
    info: function (event, data) { return log(event, data, "info"); },
    warn: function (event, data) { return log(event, data, "warn"); },
    error: function (event, data) { return log(event, data, "error"); }
  });
})();`;

/** The shim source alone (for the check harness). */
export const LOG_SHIM_JS = SHIM_JS;

/** The tag injected into the document. */
export const LOG_SHIM = `<script ${LOG_SHIM_MARKER}>${SHIM_JS}</script>`;

const HEAD_OPEN = /<head\b[^>]*>/i;
const HTML_OPEN = /<html\b[^>]*>/i;
const DOCTYPE = /^\s*<!doctype[^>]*>/i;
const FIRST_SCRIPT = /<script\b/i;

/**
 * Insert the shim once, with the same placement rules as injectSpeechShim:
 * after <head>, else after <html>, else after a leading <!doctype>, else at
 * the start; never after the document's first <script> (which is the speech
 * shim when present, so both helpers exist before any app script runs).
 * Idempotent.
 */
export function injectLogShim(html: string | undefined): string | undefined {
  if (html === undefined) return undefined;
  if (html.includes(`<script ${LOG_SHIM_MARKER}`)) return html;
  let at = 0;
  const head = HEAD_OPEN.exec(html);
  const root = HTML_OPEN.exec(html);
  const doctype = DOCTYPE.exec(html);
  if (head) at = head.index + head[0].length;
  else if (root) at = root.index + root[0].length;
  else if (doctype) at = doctype.index + doctype[0].length;
  const script = FIRST_SCRIPT.exec(html);
  if (script && script.index < at) at = script.index;
  return html.slice(0, at) + LOG_SHIM + html.slice(at);
}
