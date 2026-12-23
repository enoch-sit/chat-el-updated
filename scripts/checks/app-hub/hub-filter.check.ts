// Feature: teacher-app-hub-logs-share, Property 29: Hub filters combine as an intersection
import assert from "node:assert/strict";
import fc from "fast-check";
import { filterHubItems, type HubFilters } from "@/lib/app-hub/filter";
import { SHARE_STATES, type ShareState } from "@/lib/share-control";
import type { SubjectValue } from "@/lib/subjects";
import { prop } from "../speech/harness";

const SUBJECTS: SubjectValue[] = ["math", "chinese", "english", "science", "humanities"];
const arbItem = fc.record({
  id: fc.uuid(),
  title: fc.string({ maxLength: 12, unit: fc.constantFrom(..."abcABC 分數".split("")) }),
  subject: fc.constantFrom(...SUBJECTS),
  shareState: fc.option(fc.constantFrom(...SHARE_STATES), { nil: undefined }),
});
const arbFilters: fc.Arbitrary<HubFilters> = fc.record({
  search: fc.string({ maxLength: 4, unit: fc.constantFrom(..."abAB 分".split("")) }),
  subject: fc.constantFrom<SubjectValue | "all">("all", ...SUBJECTS),
  state: fc.constantFrom<ShareState | "all">("all", ...SHARE_STATES),
});

prop(
  "the combined filter equals the intersection of the three single filters",
  fc.tuple(fc.array(arbItem, { maxLength: 20 }), arbFilters),
  ([items, f]) => {
    const q = f.search.trim().toLocaleLowerCase();
    const bySearch = new Set(filterHubItems(items, { search: f.search, subject: "all", state: "all" }).map((i) => i.id));
    const bySubject = new Set(filterHubItems(items, { search: "", subject: f.subject, state: "all" }).map((i) => i.id));
    const byState = new Set(filterHubItems(items, { search: "", subject: "all", state: f.state }).map((i) => i.id));
    const combined = filterHubItems(items, f);
    assert.deepEqual(
      combined.map((i) => i.id),
      items.filter((i) => bySearch.has(i.id) && bySubject.has(i.id) && byState.has(i.id)).map((i) => i.id),
    );
    for (const i of combined) {
      assert.ok(q === "" || i.title.toLocaleLowerCase().includes(q));
      assert.ok(f.subject === "all" || i.subject === f.subject);
      assert.ok(f.state === "all" || i.shareState === f.state);
    }
  },
);
