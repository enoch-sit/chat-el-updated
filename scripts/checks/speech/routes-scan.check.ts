// Source scans for the route files, the service wiring and server-only modules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { check } from "./harness";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

check("route files: nodejs runtime, error name only", () => {
  for (const [route, method] of [
    ["status", "GET"],
    ["tts", "POST"],
    ["recognize", "POST"],
    ["pronunciation", "POST"],
  ]) {
    const src = read(`app/api/speech/${route}/route.ts`);
    assert.match(src, /export const runtime = "nodejs";/);
    assert.match(src, new RegExp(`export async function ${method}\\(`));
    assert.match(src, /error instanceof Error \? error\.name : "unknown"/);
    assert.ok(!/console\.\w+\([^)]*,\s*error\)/.test(src), `${route} logs the error object`);
  }
});

check("service reuses loadAppForViewer; handlers build no not_found of their own", () => {
  assert.match(read("lib/speech/service.ts"), /loadAppForViewer/);
  assert.ok(!read("lib/speech/handlers.ts").includes('"not_found"'));
});

check("server-only modules start with import server-only", () => {
  for (const f of ["lib/speech/rate-limit.ts", "lib/speech/usage.ts", "lib/speech/service.ts", "lib/speech/usage-query.ts", "lib/speech/config.ts"]) {
    assert.match(read(f), /^import "server-only";/, f);
  }
});

check("client-safe modules do not import server-only code", () => {
  for (const f of [
    "lib/speech/catalog.ts",
    "lib/speech/protocol.ts",
    "lib/speech/validate.ts",
    "lib/speech/wav.ts",
    "lib/speech/cost.ts",
    "lib/speech/prompt.ts",
    "components/custom-tools/speech/speech-shim.ts",
    "components/custom-tools/speech/useSpeechBridge.ts",
    "components/custom-tools/speech/recorder.ts",
  ]) {
    const src = read(f);
    assert.ok(!src.includes('"server-only"'), f);
    assert.ok(!/from "@\/models\//.test(src), f);
    assert.ok(!src.includes("lib/speech/config"), f);
  }
});
