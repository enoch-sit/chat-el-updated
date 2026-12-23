// Feature: teacher-app-hub-logs-share, Property 15: Log shim injection
import assert from "node:assert/strict";
import fc from "fast-check";
import { injectLogShim, LOG_SHIM } from "@/components/custom-tools/log/log-shim";
import { injectSpeechShim } from "@/components/custom-tools/speech/speech-shim";
import { check, prop } from "../speech/harness";

const randomCase = (s: string) => fc.array(fc.boolean(), { minLength: s.length, maxLength: s.length }).map((flags) =>
  s.split("").map((ch, i) => (flags[i] ? ch.toUpperCase() : ch.toLowerCase())).join(""),
);

const arbDoc: fc.Arbitrary<string> = fc
  .record({
    doctype: fc.boolean(),
    html: fc.boolean(),
    head: fc.boolean(),
    scriptInHead: fc.boolean(),
    body: fc.string({ maxLength: 30, unit: fc.constantFrom(..."abc <>/=".split("")) }),
    tagCase: randomCase("head"),
    scriptCase: randomCase("script"),
    withSpeech: fc.boolean(),
  })
  .map((r) => {
    let s = "";
    if (r.doctype) s += "<!doctype html>";
    if (r.html) s += '<html lang="en">';
    if (r.head) s += `<${r.tagCase}><meta charset="utf-8">`;
    if (r.scriptInHead) s += `<${r.scriptCase}>var a=1;</${r.scriptCase}>`;
    if (r.head) s += `</${r.tagCase}>`;
    s += `<body>${r.body}<script>go()</script></body>`;
    if (r.html) s += "</html>";
    return r.withSpeech ? injectSpeechShim(s)! : s;
  });

prop("injectLogShim: once, removable, before the first script, idempotent", arbDoc, (doc) => {
  const out = injectLogShim(doc)!;
  assert.equal(out.split(LOG_SHIM).length - 1, 1, "exactly once");
  const at = out.indexOf(LOG_SHIM);
  assert.equal(out.slice(0, at) + out.slice(at + LOG_SHIM.length), doc, "removing it gives the original");
  const firstScript = doc.search(/<script\b/i);
  if (firstScript >= 0) assert.ok(at <= firstScript, "before the first script");
  assert.equal(injectLogShim(out), out, "idempotent");
});

check("injectLogShim keeps undefined and goes after <head>", () => {
  assert.equal(injectLogShim(undefined), undefined);
  const out = injectLogShim("<html><head><title>x</title></head><body></body></html>")!;
  assert.ok(out.startsWith(`<html><head>${LOG_SHIM}<title>`));
});
