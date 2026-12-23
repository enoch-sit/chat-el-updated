// Feature: teacher-app-hub-logs-share, Property 26: Actor redaction for non-admin viewers
import assert from "node:assert/strict";
import fc from "fast-check";
import { redactActors } from "@/lib/app-logs/read-handler";
import { prop } from "../speech/harness";
import { arbApiRow, arbCustomRow } from "./read-fakes";

prop(
  "non-admins see names only for actors at the owner's school; admins see everything",
  fc.tuple(
    fc.array(fc.oneof(arbApiRow, arbCustomRow), { maxLength: 10 }),
    fc.constantFrom("admin", "teacher", "student"),
    fc.constantFrom<string | null>("5c0a00000000000000000001", "5c0b00000000000000000002", null),
  ),
  ([items, role, ownerSchoolId]) => {
    const out = redactActors(items, { role: role as "admin" | "teacher" | "student" }, ownerSchoolId);
    assert.equal(out.length, items.length);
    out.forEach((o, i) => {
      const before = items[i]!;
      if (role === "admin" || before.schoolId === ownerSchoolId) assert.deepEqual(o, before);
      else {
        assert.equal(o.displayName, null);
        assert.equal(o.role, before.role);
        assert.deepEqual({ ...o, displayName: before.displayName }, before);
      }
    });
  },
);
