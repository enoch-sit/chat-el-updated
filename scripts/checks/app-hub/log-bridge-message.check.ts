// Feature: teacher-app-hub-logs-share, Property 17: Bridge message validation and app identity
import assert from "node:assert/strict";
import fc from "fast-check";
import { logApiRequest, parseLogRequestMessage } from "@/components/custom-tools/log/log-protocol";
import { validateCustomLog } from "@/lib/app-logs/custom-log-validate";
import { prop } from "../speech/harness";
import { arbPayload } from "./custom-log-gen";

const arbMessage = fc.record(
  {
    type: fc.constantFrom("chatel-log", "chatel-speech", 3),
    requestId: fc.oneof(fc.string({ minLength: 1, maxLength: 64 }), fc.constantFrom("", "r".repeat(65), 7)),
    action: fc.constantFrom("status", "log", "delete", undefined),
    payload: arbPayload,
    appId: fc.constantFrom("ffffffffffffffffffffffff", "../../other"),
  },
  { requiredKeys: [] },
);

prop(
  "accepted iff type, requestId, action and (for log) payload are valid; the path uses the Workspace app id",
  fc.tuple(arbMessage, fc.constantFrom("aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb")),
  ([m, workspaceAppId]) => {
    const r = parseLogRequestMessage(m);
    const idOk = typeof m.requestId === "string" && m.requestId.length >= 1 && m.requestId.length <= 64;
    const expected =
      m.type === "chatel-log" &&
      idOk &&
      (m.action === "status" || (m.action === "log" && validateCustomLog(m.payload).ok));
    assert.equal(r.ok, expected);
    if (!r.ok) {
      assert.equal(r.requestId, idOk ? m.requestId : null);
      return;
    }
    if (r.message.action === "log") {
      const req = logApiRequest(workspaceAppId, r.payload!);
      assert.equal(req.path, `/api/custom-tools/${workspaceAppId}/logs`);
      assert.ok(!req.path.includes(String(m.appId)));
      assert.deepEqual(Object.keys(JSON.parse(req.body)).sort(), ["data", "event", "level"]);
    }
  },
  { numRuns: 500 },
);
