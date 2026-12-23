// Feature: teacher-app-hub-logs-share, Property 20: Custom log data round trip
import assert from "node:assert/strict";
import { validateCustomLog } from "@/lib/app-logs/custom-log-validate";
import { prop } from "../speech/harness";
import { arbPayload } from "./custom-log-gen";

prop(
  "accepted data deep-equals its JSON round trip, and survives a store-and-read",
  arbPayload,
  (p) => {
    const r = validateCustomLog(p);
    if (!r.ok) return;
    const input = (p as { data?: unknown }).data;
    const expected = input === undefined ? null : JSON.parse(JSON.stringify(input));
    assert.deepStrictEqual(r.value.data, expected);
    // The in-memory stand-in for the database: structured clone, then read back.
    const stored = structuredClone({ data: r.value.data });
    assert.deepStrictEqual(stored.data, expected);
  },
  { numRuns: 1000 },
);
