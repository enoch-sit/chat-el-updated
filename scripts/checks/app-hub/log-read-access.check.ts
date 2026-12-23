// Feature: teacher-app-hub-logs-share, Property 25: Log read access outcomes
import assert from "node:assert/strict";
import fc from "fast-check";
import { permissionsFor } from "@/lib/custom-tools-policy";
import { handleLogRead } from "@/lib/app-logs/read-handler";
import { propAsync } from "../speech/harness";
import { arbAppDoc, arbPolicies, toRecord, USERS, viewerOf } from "./fakes";
import { arbApiRow, arbCustomRow, makeReadDeps, makeStore } from "./read-fakes";

const VIEWERS = ["AD", "T1", "T2", "T3", "S1", "S2", "S3", "TB", "SB", "none", "bearer"] as const;

propAsync(
  "401 without a session or with Bearer, 404 without read, 403 (no data) without edit, else 200",
  fc.tuple(fc.constantFrom(...VIEWERS), arbAppDoc, arbPolicies, fc.array(arbApiRow, { maxLength: 3 }), fc.array(arbCustomRow, { maxLength: 3 })),
  async ([who, doc, policies, api, custom]) => {
    const viewer = who === "none" ? null : viewerOf(USERS[who === "bearer" ? "T1" : who]!);
    const store = makeStore(api, custom, doc._id);
    const deps = makeReadDeps({ viewer, doc, policies, store });
    const headers: Record<string, string> = who === "bearer" ? { Authorization: "Bearer tok" } : {};
    const res = await handleLogRead(new Request(`http://localhost/api/custom-tools/${doc._id}/logs`, { headers }), doc._id, deps);
    const body = (await res.json()) as Record<string, unknown>;
    if (who === "none" || who === "bearer") {
      assert.equal(res.status, 401);
      assert.equal(body.code, "unauthorized");
    } else {
      // Same `now` as the deps (permission does not depend on it for owners/admins).
      const perms = permissionsFor(viewer!, toRecord(doc, policies), new Date(deps.now()));
      if (!perms.canRead) {
        assert.equal(res.status, 404);
        assert.equal(body.code, "not_found");
      } else if (!perms.canEdit) {
        assert.equal(res.status, 403);
        assert.deepEqual(Object.keys(body).sort(), ["code", "error"]);
        assert.equal(body.code, "forbidden");
      } else {
        assert.equal(res.status, 200);
        assert.ok(Array.isArray(body.items));
      }
    }
    assert.equal(store.calls.api + store.calls.custom > 0, res.status === 200);
  },
  { numRuns: 300 },
);
