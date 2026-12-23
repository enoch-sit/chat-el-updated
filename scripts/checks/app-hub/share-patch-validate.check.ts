// Feature: teacher-app-hub-logs-share, Property 9: Share PATCH input validation
import assert from "node:assert/strict";
import fc from "fast-check";
import { ISO_DATE_TIME, parseSharePatch, SHARE_PATCH_FIELDS, type SchoolSharePolicy } from "@/lib/share-control";
import { check, prop } from "../speech/harness";
import { arbClassIds, arbStored, CLASS_POOL } from "./arbitraries";
import { arbAnyBody, NOW } from "./share-patch-gen";

/** Everything allowed, so rule 5 (policy) never fires. */
const OPEN: SchoolSharePolicy = { studentShareScope: "school_classes", allowColleagueShare: true, allowCustomLogging: true };

const isDateish = (v: unknown) => v === null || (typeof v === "string" && ISO_DATE_TIME.test(v) && Number.isFinite(Date.parse(v)));

/** Reference for rules 1 to 4 and 6. */
function violates(body: unknown, stored: { shareStartsAt: Date | null; shareEndsAt: Date | null }, shareable: string[]): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return true;
  const b = body as Record<string, unknown>;
  if (!SHARE_PATCH_FIELDS.some((f) => b[f] !== undefined)) return true;
  for (const f of ["sharedWithStudents", "sharedWithColleagues", "paused", "speechEnabled", "customLoggingEnabled"]) {
    if (b[f] !== undefined && typeof b[f] !== "boolean") return true;
  }
  for (const f of ["startsAt", "endsAt"]) if (b[f] !== undefined && !isDateish(b[f])) return true;
  if (b.classIds !== undefined && !Array.isArray(b.classIds)) return true;
  if (typeof b.endsAt === "string" && Date.parse(b.endsAt) <= NOW.getTime()) return true;
  const start = b.startsAt !== undefined ? (b.startsAt === null ? null : Date.parse(b.startsAt as string)) : (stored.shareStartsAt?.getTime() ?? null);
  const end = b.endsAt !== undefined ? (b.endsAt === null ? null : Date.parse(b.endsAt as string)) : (stored.shareEndsAt?.getTime() ?? null);
  if (start !== null && end !== null && start >= end) return true;
  if (b.sharedWithStudents === true) {
    if (!Array.isArray(b.classIds)) return true;
    if (!b.classIds.some((id) => typeof id === "string" && shareable.includes(id))) return true;
  }
  return false;
}

prop(
  "parseSharePatch returns 400 validation exactly when rules 1-4 or 6 fail",
  fc.tuple(arbStored, arbClassIds, arbAnyBody),
  ([stored, shareable, body]) => {
    const r = parseSharePatch({ body, stored, policy: OPEN, shareableClassIds: shareable, now: NOW });
    const expectBad = violates(body, stored, shareable);
    assert.equal(!r.ok, expectBad);
    if (!r.ok) {
      assert.equal(r.status, 400);
      assert.equal(r.code, "validation");
      assert.ok(!("update" in r));
    }
  },
  { numRuns: 500 },
);

check("one named example per 400 message", () => {
  const stored = {
    sharedWithStudents: false,
    sharedClassIds: [],
    sharedWithColleagues: false,
    sharePaused: false,
    shareStartsAt: null,
    shareEndsAt: null,
    speechEnabled: true,
    customLoggingEnabled: true,
  };
  const run = (body: unknown) => parseSharePatch({ body, stored, policy: OPEN, shareableClassIds: [CLASS_POOL[0]!], now: NOW });
  const msg = (body: unknown) => {
    const r = run(body);
    assert.equal(r.ok, false);
    return (r as { message: string }).message;
  };
  assert.equal(msg({}), "sharedWithStudents is required");
  assert.equal(msg({ other: 1 }), "sharedWithStudents is required");
  assert.equal(msg(null), "sharedWithStudents is required");
  assert.equal(msg({ sharedWithColleagues: "yes" }), "sharedWithColleagues must be a boolean");
  assert.equal(msg({ sharedWithStudents: true }), "請選擇要分享的班別");
  assert.equal(msg({ sharedWithStudents: true, classIds: ["elsewhere"] }), "請選擇最少一個本校班別");
  assert.match(msg({ paused: "on" }), /paused must be a boolean/);
  assert.match(msg({ startsAt: "2027-01-15T08:00" }), /ISO 8601/, "no offset");
  assert.ok(run({ endsAt: NOW.toISOString() }).ok === false, "end at now");
  assert.ok(
    run({ startsAt: new Date(NOW.getTime() + 7200_000).toISOString(), endsAt: new Date(NOW.getTime() + 3600_000).toISOString() }).ok ===
      false,
    "start after end",
  );
  assert.ok(run({ paused: true }).ok, "a single new field is enough");
});
