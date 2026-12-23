// Feature: teacher-app-hub-logs-share, Property 21: Log ingest check order
import assert from "node:assert/strict";
import fc from "fast-check";
import { handleLogIngest } from "@/lib/app-logs/ingest-handler";
import { check, propAsync } from "../speech/harness";
import { arbPolicy } from "./arbitraries";
import { ingestRequest, LOG_APP_ID, makeIngestDeps } from "./log-fakes";

/** A body of exactly `n` bytes that is a valid payload when n is big enough. */
function bodyOfSize(n: number): string {
  const base = JSON.stringify({ level: "info", event: "quiz.done", data: { s: "" } });
  const pad = Math.max(0, n - base.length);
  return JSON.stringify({ level: "info", event: "quiz.done", data: { s: "x".repeat(pad) } });
}

propAsync(
  "the response is the first failing check; the writer runs iff all pass",
  fc.record({
    bearer: fc.boolean(),
    session: fc.boolean(),
    viewerOk: fc.boolean(),
    limited: fc.boolean(),
    size: fc.constantFrom<"small" | "8192" | "8193">("small", "small", "8192", "8193"),
    contentType: fc.constantFrom<string | null>("application/json", "application/json; charset=utf-8", "text/plain", null),
    payload: fc.constantFrom<"valid" | "badJson" | "badEvent" | "tooLargeData">("valid", "valid", "badJson", "badEvent", "tooLargeData"),
    readable: fc.boolean(),
    loggingOn: fc.boolean(),
    ownerPolicy: arbPolicy,
    callerPolicy: fc.option(arbPolicy, { nil: null }),
  }),
  async (c) => {
    let body: string;
    if (c.size === "8192") body = bodyOfSize(8192);
    else if (c.size === "8193") body = bodyOfSize(8193);
    else if (c.payload === "badJson") body = "{not json";
    else if (c.payload === "badEvent") body = JSON.stringify({ level: "info", event: " bad" });
    else if (c.payload === "tooLargeData") body = JSON.stringify({ level: "info", event: "e", data: ["a".repeat(1000), "a".repeat(1000), "a".repeat(1000), "a".repeat(1000), "a".repeat(200)] });
    else body = JSON.stringify({ level: "warn", event: "quiz.done", data: { score: 8 } });
    const { deps, written } = makeIngestDeps({
      session: c.session,
      viewerOk: c.viewerOk,
      rate: c.limited ? { allowed: false, retryAfterSeconds: 9 } : { allowed: true },
      readable: c.readable,
      customLoggingEnabled: c.loggingOn,
      ownerPolicy: c.ownerPolicy,
      callerPolicy: c.callerPolicy,
    });
    const res = await handleLogIngest(ingestRequest(body, { bearer: c.bearer, contentType: c.contentType }), LOG_APP_ID, deps);
    const json = (await res.json()) as { code?: string; ok?: boolean };
    const bytes = new TextEncoder().encode(body).length;
    const jsonType = c.contentType !== null && c.contentType.startsWith("application/json");
    // Padded bodies hold one string over 1,000 characters: invalid payloads.
    const bodyValid = c.size === "small" && c.payload === "valid";
    const loggingEffective = c.loggingOn && c.ownerPolicy.allowCustomLogging && (c.callerPolicy === null || c.callerPolicy.allowCustomLogging);
    let expected: [number, string | undefined];
    if (c.bearer) expected = [401, "unauthorized"];
    else if (!c.session) expected = [401, "unauthorized"];
    else if (!c.viewerOk) expected = [403, "forbidden"];
    else if (c.limited) expected = [429, "rate_limited"];
    else if (bytes > 8192) expected = [413, "too_large"];
    else if (!jsonType) expected = [400, "validation"];
    else if (c.size === "small" && c.payload === "tooLargeData") expected = [413, "too_large"];
    else if (!bodyValid) expected = [400, "validation"];
    else if (!c.readable) expected = [404, "not_found"];
    else if (!loggingEffective) expected = [403, "logging_disabled"];
    else expected = [201, undefined];
    assert.deepEqual([res.status, json.code], expected, JSON.stringify({ ...c, bytes }));
    assert.equal(written.length, expected[0] === 201 ? 1 : 0);
    assert.equal(res.headers.get("cache-control"), "no-store");
    if (expected[0] === 429) assert.equal(res.headers.get("retry-after"), "9");
    if (expected[0] === 201) {
      assert.deepEqual(json, { ok: true });
      assert.equal(written[0]!.subject, "science");
      assert.equal(written[0]!.appId, LOG_APP_ID);
      assert.equal(written[0]!.displayName, "Live Name");
    }
  },
  { numRuns: 400 },
);

check("a declared Content-Length over 8 KB is refused before reading", async () => {
  const { deps, calls } = makeIngestDeps();
  const res = await handleLogIngest(ingestRequest("{}", { declaredLength: 9000 }), LOG_APP_ID, deps);
  assert.equal(res.status, 413);
  assert.ok(!calls.includes("load"));
});

check("the stored record has the caller identity and exactly the sent data", async () => {
  const { deps, written, viewer } = makeIngestDeps();
  const data = { score: 8, steps: ["a", "b"], meta: {} };
  const res = await handleLogIngest(ingestRequest(JSON.stringify({ level: "info", event: "quiz.done", data })), "ignored-id", deps);
  assert.equal(res.status, 201);
  assert.deepEqual(written[0], {
    appId: LOG_APP_ID,
    subject: "science",
    userId: viewer.userId,
    displayName: "Live Name",
    role: viewer.role,
    schoolId: viewer.schoolId,
    level: "info",
    event: "quiz.done",
    data,
  });
});
