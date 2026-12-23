// Search and filters of the Teacher App Hub, applied in the browser. Pure.

import type { ShareState } from "@/lib/share-control";
import type { SubjectValue } from "@/lib/subjects";

export interface HubFilters {
  search: string;
  subject: SubjectValue | "all";
  state: ShareState | "all";
}

/**
 * Keep items whose title contains the trimmed, lower-cased search text, in
 * the selected subject, with the selected share state (items without a state
 * never match a state filter).
 */
export function filterHubItems<T extends { title: string; subject: SubjectValue; shareState?: ShareState }>(
  items: readonly T[],
  f: HubFilters,
): T[] {
  const q = f.search.trim().toLocaleLowerCase();
  return items.filter(
    (item) =>
      (q === "" || item.title.toLocaleLowerCase().includes(q)) &&
      (f.subject === "all" || item.subject === f.subject) &&
      (f.state === "all" || item.shareState === f.state),
  );
}
