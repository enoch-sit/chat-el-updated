// Feature: teacher-app-hub-logs-share, Property 30: Date-time input round trip
import assert from "node:assert/strict";
import fc from "fast-check";
import { fromLocalInputValue, toLocalInputValue } from "@/components/custom-tools/share/datetime";
import { ISO_DATE_TIME } from "@/lib/share-control";
import { check, prop } from "../speech/harness";

const MIN = Date.UTC(2000, 0, 1);
const MAX = Date.UTC(2100, 0, 1);

prop(
  "minute-precision instants survive toLocalInputValue -> fromLocalInputValue",
  fc.integer({ min: MIN / 60_000, max: MAX / 60_000 }).map((m) => new Date(m * 60_000)),
  (d) => {
    const iso = d.toISOString();
    const local = toLocalInputValue(iso);
    assert.match(local, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    const back = fromLocalInputValue(local);
    assert.equal(back, iso);
    assert.match(back!, ISO_DATE_TIME);
  },
  { numRuns: 500 },
);

check("empty and invalid values", () => {
  assert.equal(toLocalInputValue(null), "");
  assert.equal(toLocalInputValue("nope"), "");
  assert.equal(fromLocalInputValue(""), null);
  assert.equal(fromLocalInputValue("2027-01-15"), null);
});
