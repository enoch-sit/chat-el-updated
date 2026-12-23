// Feature: teacher-app-hub-logs-share, Property 6: Read filter equals the permission predicate
import assert from "node:assert/strict";
import fc from "fast-check";
import sift from "sift";
import { appSubject, permissionsFor, readFilter } from "@/lib/custom-tools-policy";
import { prop } from "../speech/harness";
import { arbAppDoc, arbNow, arbPolicies, arbViewer, toCtx, toRecord, toSiftable } from "./fakes";

prop(
  "readFilter through sift matches exactly the readable apps of the subject",
  fc.tuple(arbViewer, arbAppDoc, arbPolicies, arbNow, fc.constantFrom<"all" | "math" | "english">("all", "math", "english")),
  ([viewer, doc, policies, now, subject]) => {
    const canRead = permissionsFor(viewer, toRecord(doc, policies), now).canRead;
    const expected = canRead && (subject === "all" || appSubject(doc) === subject);
    const filter = readFilter(viewer, subject, toCtx(viewer, policies), now);
    const matched = filter === null ? false : sift(toSiftable(filter) as Parameters<typeof sift>[0])(doc);
    assert.equal(matched, expected, JSON.stringify({ viewer: viewer.userId, doc, policies, now, subject }));
  },
  { numRuns: 2000 },
);
