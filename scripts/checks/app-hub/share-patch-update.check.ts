// Feature: teacher-app-hub-logs-share, Property 8: Share PATCH updates only the supplied fields
import assert from "node:assert/strict";
import fc from "fast-check";
import { parseSharePatch, type StoredShare } from "@/lib/share-control";
import { prop } from "../speech/harness";
import { arbClassIds, arbPolicy, arbStored } from "./arbitraries";
import { arbTypedBody, NOW } from "./share-patch-gen";

const setOf = (ids: readonly string[]) => [...new Set(ids)].sort();
const time = (d: Date | null) => (d ? d.getTime() : null);

prop(
  "an accepted PATCH replaces exactly the supplied fields",
  fc.tuple(arbStored, arbPolicy, arbClassIds, arbTypedBody),
  ([stored, policy, shareable, body]) => {
    const r = parseSharePatch({ body, stored, policy, shareableClassIds: shareable, now: NOW });
    if (!r.ok) return;
    const has = (k: string) => body[k] !== undefined;
    const next = r.next;
    assert.equal(next.sharedWithStudents, has("sharedWithStudents") ? body.sharedWithStudents : stored.sharedWithStudents);
    assert.equal(
      next.sharedWithColleagues,
      has("sharedWithColleagues") ? body.sharedWithColleagues : stored.sharedWithColleagues,
    );
    assert.equal(next.sharePaused, has("paused") ? body.paused : stored.sharePaused);
    assert.equal(next.speechEnabled, has("speechEnabled") ? body.speechEnabled : stored.speechEnabled);
    assert.equal(
      next.customLoggingEnabled,
      has("customLoggingEnabled") ? body.customLoggingEnabled : stored.customLoggingEnabled,
    );
    const iso = (v: unknown) => (v === null ? null : Date.parse(v as string));
    assert.equal(time(next.shareStartsAt), has("startsAt") ? iso(body.startsAt) : time(stored.shareStartsAt));
    assert.equal(time(next.shareEndsAt), has("endsAt") ? iso(body.endsAt) : time(stored.shareEndsAt));
    if (body.sharedWithStudents === true) {
      const picked = setOf((body.classIds as string[]).filter((id) => shareable.includes(id)));
      assert.deepEqual(setOf(next.sharedClassIds), picked);
    } else {
      assert.deepEqual(next.sharedClassIds, stored.sharedClassIds, "classes kept");
    }
    // update holds only changed fields, and applying it gives `next`.
    for (const [k, v] of Object.entries(r.update)) {
      const before = stored[k as keyof StoredShare];
      assert.notDeepEqual(v, before, `unchanged field ${k} in update`);
    }
    const applied = { ...stored, ...r.update };
    assert.deepEqual(setOf(applied.sharedClassIds), setOf(next.sharedClassIds));
    assert.equal(time(applied.shareStartsAt), time(next.shareStartsAt));
    assert.equal(time(applied.shareEndsAt), time(next.shareEndsAt));
    assert.equal(applied.sharePaused, next.sharePaused);
  },
  { numRuns: 300 },
);
