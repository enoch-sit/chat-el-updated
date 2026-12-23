// Builds the Teacher App Hub response from the readable apps. Pure: the
// service passes the documents, owners, policies and log counts it loaded.

import { accessSource, permissionsFor, type AppRecord, type AppViewer } from "@/lib/custom-tools-policy";
import type { AppPermissions, AppSource } from "@/lib/custom-tools";
import {
  effectiveAudience,
  effectiveCustomLogging,
  effectiveShareState,
  isPolicyRestricted,
  resolveShareControls,
  type CreatorShare,
  type SchoolSharePolicy,
} from "@/lib/share-control";
import type { SubjectValue } from "@/lib/subjects";
import type { LogWindowCounts } from "@/lib/app-logs/types";
import type { HubOwnItem, HubResponse, HubSharedItem } from "@/lib/app-hub/types";

type Id = string | { toString(): string };

/** The app fields the hub reads (SUMMARY_FIELDS: no HTML). */
export interface HubDoc {
  _id: Id;
  userId: string;
  subject?: SubjectValue;
  title: string;
  sub?: string;
  group?: string;
  icon: string;
  iconBg: string;
  sharedWithStudents?: boolean;
  sharedClassIds?: Id[];
  sharedWithColleagues?: boolean;
  assignments?: { kind: "user" | "class" | "school"; id: Id; roles?: ("teacher" | "student")[] }[];
  sharePaused?: unknown;
  shareStartsAt?: unknown;
  shareEndsAt?: unknown;
  speechEnabled?: unknown;
  customLoggingEnabled?: unknown;
  updatedAt: Date | string;
}

export interface HubOwner {
  name: string;
  authorSchoolId: string | null;
  classIds: string[];
  sharePolicy: SchoolSharePolicy;
}

const UNKNOWN: HubOwner = {
  name: "",
  authorSchoolId: null,
  classIds: [],
  sharePolicy: { studentShareScope: "school_classes", allowColleagueShare: true, allowCustomLogging: true },
};

function creatorShare(doc: HubDoc): CreatorShare {
  return {
    sharedWithStudents: !!doc.sharedWithStudents,
    sharedClassIds: (doc.sharedClassIds ?? []).map(String),
    sharedWithColleagues: !!doc.sharedWithColleagues,
  };
}

/** The same record toAppRecord builds on the server. */
export function hubRecord(doc: HubDoc, owner: HubOwner): AppRecord {
  const c = resolveShareControls(doc);
  return {
    subject: doc.subject,
    userId: doc.userId,
    authorSchoolId: owner.authorSchoolId,
    ...creatorShare(doc),
    assignments: (doc.assignments ?? []).map((a) => ({ kind: a.kind, id: String(a.id), roles: a.roles ?? [] })),
    sharePaused: c.sharePaused,
    shareStartsAt: c.shareStartsAt,
    shareEndsAt: c.shareEndsAt,
    authorSharePolicy: owner.sharePolicy,
    authorClassIds: owner.classIds,
  };
}

export interface ClassifiedDoc {
  doc: HubDoc;
  owner: HubOwner;
  perms: AppPermissions;
  source: AppSource;
}

/** The readable docs with their source, at one `now` (drops anything unreadable: drift guard). */
export function classifyHubDocs(
  viewer: AppViewer,
  docs: readonly HubDoc[],
  owners: Map<string, HubOwner>,
  now: Date,
): ClassifiedDoc[] {
  return docs.flatMap((doc) => {
    const owner = owners.get(doc.userId) ?? UNKNOWN;
    const record = hubRecord(doc, owner);
    const perms = permissionsFor(viewer, record, now);
    const source = accessSource(viewer, record, now);
    if (!perms.canRead || !source) return [];
    return [{ doc, owner, perms, source }];
  });
}

/** Ids of the teacher's own apps (for the log counts). */
export function hubOwnIds(classified: readonly ClassifiedDoc[]): string[] {
  return classified.filter((c) => c.source === "own").map((c) => String(c.doc._id));
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const ZERO: LogWindowCounts = { api: 0, apiErrors: 0, custom: 0, customErrors: 0 };

function base(doc: HubDoc) {
  return {
    id: String(doc._id),
    subject: doc.subject ?? "math",
    title: doc.title,
    sub: doc.sub ?? "",
    group: doc.group ?? "",
    icon: doc.icon,
    iconBg: doc.iconBg,
    updatedAt: new Date(doc.updatedAt).toISOString(),
  };
}

/** own -> mine; shared / assigned -> shared. Shared items carry no controls, audience or counts. */
export function buildHubResponse(i: {
  classified: readonly ClassifiedDoc[];
  /** The teacher's own school policy (custom logging needs both schools). */
  callerPolicy: SchoolSharePolicy | null;
  counts: Map<string, LogWindowCounts>;
  now: Date;
}): HubResponse {
  const mine: HubOwnItem[] = [];
  const shared: HubSharedItem[] = [];
  for (const { doc, owner, source } of i.classified) {
    if (source === "own") {
      const share = creatorShare(doc);
      const controls = resolveShareControls(doc);
      const audience = effectiveAudience(share, owner.sharePolicy, owner.classIds);
      const id = String(doc._id);
      mine.push({
        ...base(doc),
        shareState: effectiveShareState(audience, controls, i.now),
        policyRestricted: isPolicyRestricted(share, audience),
        audience: { classCount: audience.classIds.length, colleagues: audience.colleagues },
        shareStartsAt: iso(controls.shareStartsAt),
        shareEndsAt: iso(controls.shareEndsAt),
        runtime: {
          speechEnabled: controls.speechEnabled,
          customLoggingEnabled: controls.customLoggingEnabled,
          customLoggingEffective: effectiveCustomLogging({
            saved: true,
            controls,
            ownerPolicy: owner.sharePolicy,
            callerPolicy: i.callerPolicy,
          }),
        },
        logCounts: { ...(i.counts.get(id) ?? ZERO) },
      });
    } else if (source === "shared" || source === "assigned") {
      shared.push({ ...base(doc), ownerName: owner.name, source });
    }
  }
  return { mine, shared, now: i.now.toISOString() };
}
