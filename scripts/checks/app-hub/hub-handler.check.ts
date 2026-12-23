// Example checks for the Hub API handler (GET /api/teacher/apps).
import assert from "node:assert/strict";
import { jsonError } from "@/lib/custom-tools";
import type { AppViewer } from "@/lib/custom-tools-policy";
import { handleHubRequest, type HubDeps } from "@/lib/app-hub/handler";
import { check } from "../speech/harness";
import { USERS, viewerOf } from "./fakes";
import { sessionOf } from "./log-fakes";

function deps(viewer: AppViewer | null, calls: string[] = []): HubDeps {
  return {
    session: async () => (viewer ? sessionOf(viewer) : null),
    resolveViewer: async () =>
      viewer ? { ok: true, viewer } : { ok: false, response: jsonError("未登錄", 401, "unauthorized") },
    listHubApps: async (_v, now) => {
      calls.push("list");
      return { mine: [], shared: [], now: now.toISOString() };
    },
    now: () => Date.UTC(2027, 0, 15),
  };
}

const req = (headers: Record<string, string> = {}) => new Request("http://localhost/api/teacher/apps", { headers });

check("hub: no session 401, Bearer 401, student/admin 403, teacher 200", async () => {
  const none = await handleHubRequest(req(), deps(null));
  assert.equal(none.status, 401);
  assert.equal(((await none.json()) as { code: string }).code, "unauthorized");
  const calls: string[] = [];
  const bearer = await handleHubRequest(req({ Authorization: "Bearer abc" }), deps(viewerOf(USERS.T1!), calls));
  assert.equal(bearer.status, 401);
  assert.equal(calls.length, 0);
  for (const u of [USERS.S1!, USERS.AD!]) {
    const res = await handleHubRequest(req(), deps(viewerOf(u)));
    assert.equal(res.status, 403, u.role);
    assert.equal(((await res.json()) as { code: string }).code, "forbidden");
  }
  const ok = await handleHubRequest(req(), deps(viewerOf(USERS.T1!)));
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ["mine", "now", "shared"]);
  assert.equal(body.now, new Date(Date.UTC(2027, 0, 15)).toISOString());
});
