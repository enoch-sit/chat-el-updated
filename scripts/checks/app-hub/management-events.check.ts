// Feature: teacher-app-hub-logs-share, Property 11: Management event contents
import assert from "node:assert/strict";
import fc from "fast-check";
import { APP_FIELDS, appChangedFields, buildManagementEvent } from "@/lib/app-logs/api-log-record";
import { check, prop } from "../speech/harness";

const arbValue = fc.string({ minLength: 3, maxLength: 12 }).map((s) => `v:${s}`);
const arbStored = fc.record({
  title: arbValue,
  sub: arbValue,
  group: arbValue,
  icon: fc.constantFrom("Variable", "Plus", "Box"),
  iconBg: fc.constantFrom("bg-blue-500", "bg-red-500"),
  html: arbValue,
});

prop(
  "app.update lists exactly the changed fields and no values",
  fc.tuple(arbStored, fc.record(
    { title: arbValue, sub: arbValue, group: arbValue, icon: fc.constantFrom("Variable", "Plus", "Box"), iconBg: fc.constantFrom("bg-blue-500", "bg-red-500"), html: arbValue },
    { requiredKeys: [] },
  ), fc.subarray([...APP_FIELDS])),
  ([stored, patch, sameAsStored]) => {
    // Some patch fields re-send the stored value.
    const p: Record<string, string> = { ...patch };
    for (const f of sameAsStored) p[f] = stored[f];
    const changed = appChangedFields(stored, p);
    const expected = APP_FIELDS.filter((f) => p[f] !== undefined && p[f] !== stored[f]);
    assert.deepEqual(changed, expected);
    const event = buildManagementEvent({ appId: "a".repeat(24), subject: "math", kind: "app", operation: "app.update", changedFields: changed });
    assert.deepEqual(event.changedFields, expected);
    assert.equal(event.changes, null);
    const json = JSON.stringify(event);
    for (const f of APP_FIELDS) {
      if (f === "icon" || f === "iconBg") continue; // fixed-list values may coincide with field names
      assert.ok(!json.includes(stored[f]), `old ${f} value leaked`);
      if (p[f]) assert.ok(!json.includes(p[f]!), `new ${f} value leaked`);
    }
  },
);

check("assignments.update stores the target count only", () => {
  const e = buildManagementEvent({
    appId: "b".repeat(24),
    subject: "science",
    kind: "app",
    operation: "assignments.update",
    targetCount: 3,
  });
  assert.equal(e.kind, "app");
  assert.equal(e.operation, "assignments.update");
  assert.equal(e.targetCount, 3);
  assert.equal(e.ok, true);
  assert.deepEqual(e.changedFields, []);
  assert.equal(e.changes, null);
});

check("missing sub or group reads as empty for change detection", () => {
  assert.deepEqual(appChangedFields({ title: "A" }, { sub: "", group: "" }), []);
  assert.deepEqual(appChangedFields({ title: "A" }, { sub: "x" }), ["sub"]);
});
