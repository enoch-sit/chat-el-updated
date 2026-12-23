// The iframe shim.
// Feature: azure-speech-teacher-apps, Property 11: Shim injection
// Feature: azure-speech-teacher-apps, Property 15: Shim request and result correlation
// Feature: azure-speech-teacher-apps, Property 16: maxSeconds clamping (shim side)
import assert from "node:assert/strict";
import fc from "fast-check";
import { injectSpeechShim, SPEECH_SHIM, SPEECH_SHIM_JS } from "@/components/custom-tools/speech/speech-shim";
import { clampMaxSeconds } from "@/lib/speech/protocol";
import { createShimHarness } from "./shim-harness";
import { check, prop, propAsync } from "./harness";

const caseArb = (s: string) => fc.array(fc.boolean(), { minLength: s.length, maxLength: s.length }).map((u) => [...s].map((c, i) => (u[i] ? c.toUpperCase() : c)).join(""));
const attrs = fc.constantFrom("", ' lang="en"', " data-x='1'");
const docArb = fc
  .record({
    doctype: fc.option(caseArb("<!doctype html>"), { nil: undefined }),
    html: fc.option(fc.tuple(caseArb("html"), attrs), { nil: undefined }),
    head: fc.option(fc.tuple(caseArb("head"), attrs), { nil: undefined }),
    headScript: fc.boolean(),
    header: fc.boolean(),
    body: fc.string({ maxLength: 40 }).map((s) => s.replace(/</g, "")),
    bodyScript: fc.option(caseArb("script"), { nil: undefined }),
  })
  .map((d) => {
    let s = d.doctype ?? "";
    if (d.html) s += `<${d.html[0]}${d.html[1]}>`;
    if (d.head) s += `<${d.head[0]}${d.head[1]}><title>t</title>${d.headScript ? "<script>var a=1</script>" : ""}</head>`;
    s += `<body>${d.header ? "<header>h</header>" : ""}${d.body}`;
    if (d.bodyScript) s += `<${d.bodyScript}>window.go()</script>`;
    s += "</body>";
    if (d.html) s += "</html>";
    return s;
  });

prop("P11 injected once, removable, before the first script, idempotent", docArb, (doc) => {
  const out = injectSpeechShim(doc)!;
  assert.equal(out.split(SPEECH_SHIM).length - 1, 1);
  const at = out.indexOf(SPEECH_SHIM);
  assert.equal(out.slice(0, at) + out.slice(at + SPEECH_SHIM.length), doc);
  const firstScript = doc.search(/<script\b/i);
  if (firstScript !== -1) assert.ok(at <= firstScript);
  const head = /<head\b[^>]*>/i.exec(doc);
  if (head && (firstScript === -1 || firstScript > head.index)) assert.equal(at, head.index + head[0].length);
  assert.equal(injectSpeechShim(out), out);
});

check("empty preview stays empty", () => {
  assert.equal(injectSpeechShim(undefined), undefined);
});

check("shim source uses no network API", () => {
  for (const banned of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon", "import("]) {
    assert.ok(!SPEECH_SHIM_JS.includes(banned), banned);
  }
});

check("API shape: frozen object with Promise methods", async () => {
  const h = createShimHarness();
  assert.ok(Object.isFrozen(h.api));
  assert.deepEqual(Object.keys(h.api).sort(), ["assess", "isAvailable", "recognize", "speak", "stop"]);
  const p = h.api.speak({ text: "hi", locale: "en-US" });
  assert.ok(p instanceof Promise);
  assert.equal(h.api.stop(), undefined);
  const req = h.posted[0]!;
  assert.equal(req.type, "chatel-speech");
  h.reply(h.parent, { type: "chatel-speech-result", requestId: req.requestId, ok: false, error: { code: "unauthorized", message: "m" } });
  await assert.rejects(p, (e: unknown) => {
    assert.equal(JSON.stringify(e), JSON.stringify({ code: "unauthorized", message: "m" }));
    return true;
  });
});

check("timeouts: speak 60 s, recognize / assess maxSeconds + 30 s, isAvailable false after 10 s", async () => {
  const h = createShimHarness();
  const speak = h.api.speak({ text: "hi", locale: "en-US" });
  const rec = h.api.recognize({ locale: "en-US", maxSeconds: 10 });
  const assess = h.api.assess({ referenceText: "hi", locale: "en-US" });
  const avail = h.api.isAvailable();
  let speakDone = false;
  speak.catch(() => (speakDone = true));
  h.advance(10_000);
  assert.equal(await avail, false);
  h.advance(29_999);
  await h.flush();
  assert.equal(speakDone, false);
  h.advance(1);
  await assert.rejects(rec, (e: unknown) => (e as { code: string }).code === "timeout");
  h.advance(5_000);
  await assert.rejects(assess, (e: unknown) => (e as { code: string }).code === "timeout");
  h.advance(15_000);
  await assert.rejects(speak, (e: unknown) => (e as { code: string }).code === "timeout");
});

check("isAvailable true only for available: true; speech_unavailable rejects", async () => {
  for (const [result, expected] of [
    [{ available: true }, true],
    [{ available: "yes" }, false],
    [{}, false],
  ] as const) {
    const h = createShimHarness();
    const p = h.api.isAvailable();
    h.reply(h.parent, { type: "chatel-speech-result", requestId: h.posted[0]!.requestId, ok: true, result });
    assert.equal(await p, expected);
  }
  for (const call of ["speak", "recognize", "assess"] as const) {
    const h = createShimHarness();
    const p = (h.api[call] as (o: unknown) => Promise<unknown>)({ text: "x", referenceText: "x", locale: "en-US" });
    h.reply(h.parent, {
      type: "chatel-speech-result",
      requestId: h.posted[0]!.requestId,
      ok: false,
      error: { code: "speech_unavailable", message: "" },
    });
    await assert.rejects(p, (e: unknown) => (e as { code: string }).code === "speech_unavailable");
  }
});

propAsync(
  "P15 each promise settles once with its own reply; foreign replies change nothing",
  fc.record({
    n: fc.integer({ min: 1, max: 10 }),
    order: fc.array(fc.nat(100), { minLength: 10, maxLength: 10 }),
    dupes: fc.boolean(),
    noise: fc.boolean(),
  }),
  async ({ n, order, dupes, noise }) => {
    const h = createShimHarness();
    const settled: { i: number; value: unknown }[] = [];
    for (let i = 0; i < n; i++) {
      h.api.speak({ text: `t${i}`, locale: "en-US" }).then(
        (value) => settled.push({ i, value }),
        (value) => settled.push({ i, value }),
      );
    }
    const ids = h.posted.map((p) => p.requestId);
    assert.equal(new Set(ids).size, n);
    for (const id of ids) assert.ok(id.length >= 1 && id.length <= 64);
    const stranger = {};
    if (noise) {
      h.reply(stranger, { type: "chatel-speech-result", requestId: ids[0], ok: true, result: "fake" });
      h.reply(h.parent, { type: "chatel-speech-result", requestId: "unknown-id", ok: true, result: "fake" });
    }
    await h.flush();
    assert.equal(settled.length, 0);
    const indices = ids.map((_, i) => i).sort((a, b) => (order[a] ?? 0) - (order[b] ?? 0));
    for (const i of indices) {
      h.reply(h.parent, { type: "chatel-speech-result", requestId: ids[i], ok: true, result: `r${i}` });
      if (dupes) h.reply(h.parent, { type: "chatel-speech-result", requestId: ids[i], ok: true, result: "dupe" });
    }
    await h.flush();
    assert.equal(settled.length, n);
    for (const s of settled) assert.equal(s.value, `r${s.i}`);
  },
);

prop("P16 the shim posts clampMaxSeconds of the same input", fc.oneof(fc.double(), fc.integer(), fc.string(), fc.constant(null), fc.constant(undefined)), (v) => {
  const h = createShimHarness();
  void h.api.recognize({ locale: "en-US", maxSeconds: v }).catch(() => {});
  void h.api.assess({ referenceText: "x", locale: "en-US", maxSeconds: v }).catch(() => {});
  assert.equal(h.posted[0]!.payload.maxSeconds, clampMaxSeconds(v));
  assert.equal(h.posted[1]!.payload.maxSeconds, clampMaxSeconds(v));
});
