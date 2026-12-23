// Wire types of GET /api/teacher/apps. Pure and client-safe.

import type { LogWindowCounts } from "@/lib/app-logs/types";
import type { ShareState } from "@/lib/share-control";
import type { SubjectValue } from "@/lib/subjects";

interface HubItemBase {
  id: string;
  subject: SubjectValue;
  title: string;
  sub: string;
  group: string;
  icon: string;
  iconBg: string;
  updatedAt: string;
}

/** One of the teacher's own apps. */
export interface HubOwnItem extends HubItemBase {
  shareState: ShareState;
  policyRestricted: boolean;
  audience: { classCount: number; colleagues: boolean };
  shareStartsAt: string | null;
  shareEndsAt: string | null;
  runtime: { speechEnabled: boolean; customLoggingEnabled: boolean; customLoggingEffective: boolean };
  logCounts: LogWindowCounts;
}

/** An app a colleague shared with the teacher, or an admin assigned. */
export interface HubSharedItem extends HubItemBase {
  ownerName: string;
  source: "shared" | "assigned";
}

export interface HubResponse {
  mine: HubOwnItem[];
  shared: HubSharedItem[];
  /** Server time used for every share state in the response. */
  now: string;
}
