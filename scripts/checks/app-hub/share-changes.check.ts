// Feature: teacher-app-hub-logs-share, Property 11: Management event contents
import assert from "node:assert/strict";
import fc from "fast-check";
import { buildManagementEvent } from "@/lib/app-logs/api-log-record";
import { parseSharePatch, shareChanges } from "@/lib/share-control";
import { prop } from "../speech/harness";
import { arbClassIds, arbPolicy, arbStored, CLASS_POOL } from "./arbitraries";
import { arbTypedBody, NOW } from "./share-patch-gen";

const ALLOWED = new Set([
  "sharedWithStudents",
  "classCount",
  "sharedWithColleagues",
  "sharePaused",
  "shareStartsAt",
  "shareEndsAt",
  "speechEnabled",
  "customLoggingEnabled",
]);

prop(
  "shareChanges: one allowed key per changed field, a class count and no class id",
  fc.tuple(arbStored, arbPolicy, arbClassIds, arbTypedBody),
  ([stored, policy, shareable, body]) => {
    const r = parseSharePatch({ body, stored, policy, shareableClassIds: shareable, now: NOW });
    if (!r.ok) return;
    const changes = shareChanges(stored, r.next);
    assert.deepEqual(r.changes, changes);
    for (const k of Object.keys(changes)) assert.ok(ALLOWED.has(k), k);
    const expectKeys: string[] = [];
    if (stored.sharedWithStudents !== r.next.sharedWithStudents) expectKeys.push("sharedWithStudents");
    const a = [...new Set(stored.sharedClassIds)].sort().join();
    const b = [...new Set(r.next.sharedClassIds)].sort().join();
    if (a !== b) expectKeys.push("classCount");
    if (stored.sharedWithColleagues !== r.next.sharedWithColleagues) expectKeys.push("sharedWithColleagues");
    if (stored.sharePaused !== r.next.sharePaused) expectKeys.push("sharePaused");
    if ((stored.shareStartsAt?.getTime() ?? null) !== (r.next.shareStartsAt?.getTime() ?? null)) expectKeys.push("shareStartsAt");
    if ((stored.shareEndsAt?.getTime() ?? null) !== (r.next.shareEndsAt?.getTime() ?? null)) expectKeys.push("shareEndsAt");
    if (stored.speechEnabled !== r.next.speechEnabled) expectKeys.push("speechEnabled");
    if (stored.customLoggingEnabled !== r.next.customLoggingEnabled) expectKeys.push("customLoggingEnabled");
    assert.deepEqual(Object.keys(changes).sort(), expectKeys.sort());
    if (changes.classCount !== undefined) assert.equal(changes.classCount, new Set(r.next.sharedClassIds).size);
    const json = JSON.stringify(
      buildManagementEvent({ appId: "a".repeat(24), subject: "math", kind: "share", operation: "share.update", changes }),
    );
    for (const id of CLASS_POOL) assert.ok(!json.includes(id), "class id leaked");
  },
  { numRuns: 300 },
);
