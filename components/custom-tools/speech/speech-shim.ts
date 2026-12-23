// window.ChatElSpeech inside a 老師自訂工具 app iframe.
//
// The app runs in <iframe srcDoc sandbox="allow-scripts"> with an opaque
// origin, so it cannot reach our API with the session cookie. The shim only
// posts messages to the parent Workspace (components/custom-tools/speech/
// useSpeechBridge.ts), which records, plays audio and calls /api/speech/*.
// It never touches the network itself. ES5 so it runs in every browser the
// apps target. Injected at the start of <head> so app scripts can use it on
// load; saved HTML is never modified.
//
// Keep clampSeconds in step with clampMaxSeconds in lib/speech/protocol.ts.

export const SPEECH_SHIM_MARKER = "data-chatel-speech";

const SHIM_JS = `(function () {
  if (window.ChatElSpeech) return;
  var pending = {}, seq = 0;
  var inFrame = false;
  try { inFrame = window.parent && window.parent !== window; } catch (e) { inFrame = false; }
  function newId() { seq += 1; return "s" + seq + "-" + Math.random().toString(36).slice(2, 10); }
  function clampSeconds(v) {
    if (v === undefined || v === null || v === "") return 15;
    var n = Math.round(Number(v));
    if (!isFinite(n)) return 15;
    return Math.min(30, Math.max(1, n));
  }
  function send(action, payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (!inFrame) {
        reject({ code: "speech_unavailable", message: "Speech is not available here." });
        return;
      }
      var id = newId();
      var timer = setTimeout(function () {
        delete pending[id];
        reject({ code: "timeout", message: "No answer from the speech service." });
      }, timeoutMs);
      pending[id] = { resolve: resolve, reject: reject, timer: timer };
      try {
        window.parent.postMessage({ type: "chatel-speech", requestId: id, action: action, payload: payload }, "*");
      } catch (e) {
        clearTimeout(timer); delete pending[id];
        reject({ code: "speech_unavailable", message: "Speech is not available here." });
      }
    });
  }
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || d.type !== "chatel-speech-result" || typeof d.requestId !== "string") return;
    if (!Object.prototype.hasOwnProperty.call(pending, d.requestId)) return;
    var p = pending[d.requestId];
    delete pending[d.requestId]; clearTimeout(p.timer);
    if (d.ok === true) p.resolve(d.result);
    else p.reject(d.error && typeof d.error.code === "string"
      ? { code: d.error.code, message: String(d.error.message || "") }
      : { code: "speech_failed", message: "" });
  });
  window.ChatElSpeech = Object.freeze({
    isAvailable: function () {
      return send("status", {}, 10000).then(function (r) { return !!(r && r.available === true); },
                                            function () { return false; });
    },
    speak: function (o) { o = o || {}; return send("speak", { text: o.text, locale: o.locale, voice: o.voice, rate: o.rate }, 60000); },
    stop: function () { send("stop", {}, 5000).then(null, function () {}); },
    recognize: function (o) { o = o || {}; var s = clampSeconds(o.maxSeconds);
      return send("recognize", { locale: o.locale, maxSeconds: s }, (s + 30) * 1000); },
    assess: function (o) { o = o || {}; var s = clampSeconds(o.maxSeconds);
      return send("assess", { referenceText: o.referenceText, locale: o.locale, maxSeconds: s }, (s + 30) * 1000); }
  });
})();`;

/** The shim source alone (for the check harness). */
export const SPEECH_SHIM_JS = SHIM_JS;

/** The tag injected into the document. */
export const SPEECH_SHIM = `<script ${SPEECH_SHIM_MARKER}>${SHIM_JS}</script>`;

const HEAD_OPEN = /<head\b[^>]*>/i;
const HTML_OPEN = /<html\b[^>]*>/i;
const DOCTYPE = /^\s*<!doctype[^>]*>/i;
const FIRST_SCRIPT = /<script\b/i;

/**
 * Insert the shim once: after <head>, else after <html>, else after a leading
 * <!doctype>, else at the start. Never after the document's first <script>.
 * Idempotent.
 */
export function injectSpeechShim(html: string | undefined): string | undefined {
  if (html === undefined) return undefined;
  if (html.includes(`<script ${SPEECH_SHIM_MARKER}`)) return html;
  let at = 0;
  const head = HEAD_OPEN.exec(html);
  const root = HTML_OPEN.exec(html);
  const doctype = DOCTYPE.exec(html);
  if (head) at = head.index + head[0].length;
  else if (root) at = root.index + root[0].length;
  else if (doctype) at = doctype.index + doctype[0].length;
  const script = FIRST_SCRIPT.exec(html);
  if (script && script.index < at) at = script.index;
  return html.slice(0, at) + SPEECH_SHIM + html.slice(at);
}
