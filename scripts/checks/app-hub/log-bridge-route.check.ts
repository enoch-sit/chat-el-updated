// Feature: teacher-app-hub-logs-share, Property 18: Bridge routing and the effective logging rule
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  decideLogRoute,
  LOG_MAX_IN_FLIGHT,
  logResultMessage,
  mapLogApiError,
  statusAvailable,
} from "@/components/custom-tools/log/log-protocol";
import { LOG_RESULT_CODES } from "@/lib/app-logs/types";
import { effectiveCustomLogging } from "@/lib/share-control";
import { check, prop } from "../speech/harness";
import { arbPolicy } from "./arbitraries";

prop(
  "status and routing follow saved + effective logging + backoff + in-flight",
  fc.record({
    saved: fc.boolean(),
    enabled: fc.boolean(),
    ownerPolicy: arbPolicy,
    callerPolicy: fc.option(arbPolicy, { nil: null }),
    backoff: fc.boolean(),
    inFlight: fc.integer({ min: 0, max: 25 }),
    code: fc.constantFrom(...LOG_RESULT_CODES),
  }),
  (c) => {
    const now = 1_000_000;
    // The Workspace takes customLogging from item.runtime (effective for the caller).
    const customLogging = effectiveCustomLogging({
      saved: c.saved,
      controls: { customLoggingEnabled: c.enabled },
      ownerPolicy: c.ownerPolicy,
      callerPolicy: c.callerPolicy,
    });
    const appId = c.saved ? "aaaaaaaaaaaaaaaaaaaaaaaa" : null;
    assert.equal(statusAvailable({ appId, customLogging }), c.saved && customLogging);
    const route = decideLogRoute({ appId, customLogging, backoffUntil: c.backoff ? now + 5000 : 0, inFlight: c.inFlight, now });
    if (!c.saved) assert.deepEqual(route, { kind: "draft" });
    else if (!customLogging) assert.deepEqual(route, { kind: "reply", code: "logging_unavailable" });
    else if (c.backoff || c.inFlight >= LOG_MAX_IN_FLIGHT) assert.deepEqual(route, { kind: "reply", code: "rate_limited" });
    else assert.deepEqual(route, { kind: "send", appId });
    const ok = logResultMessage("r1", { ok: true, result: { ok: true } });
    assert.deepEqual(Object.keys(ok).sort(), ["ok", "requestId", "result", "type"]);
    const bad = logResultMessage("r1", { ok: false, code: c.code });
    assert.deepEqual(Object.keys(bad).sort(), ["error", "ok", "requestId", "type"]);
    assert.deepEqual(Object.keys(bad.error!), ["code"]);
  },
);

check("mapLogApiError table", () => {
  assert.equal(mapLogApiError({ status: 400 }), "validation");
  assert.equal(mapLogApiError({ status: 413 }), "too_large");
  assert.equal(mapLogApiError({ status: 429 }), "rate_limited");
  assert.equal(mapLogApiError({ status: 403, code: "logging_disabled" }), "logging_unavailable");
  assert.equal(mapLogApiError({ status: 403, code: "forbidden" }), "failed");
  for (const s of [401, 404, 500, 502]) assert.equal(mapLogApiError({ status: s }), "failed");
  assert.equal(mapLogApiError({ status: 0, type: "opaqueredirect" }), "failed");
});
