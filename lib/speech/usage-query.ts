import "server-only";
import { CUSTOM_TOOLS_TOPIC } from "@/lib/custom-tools";
import { estimateSpeechCost, speechRatesConfigured } from "@/lib/speech/cost";
import { ROLE_LABELS, SUBJECT_LABELS } from "@/lib/subjects";
import { buildUsageMatch, NO_SCHOOL, type UsageFilters, type UserInfo } from "@/lib/token-usage-query";
import { SpeechUsage } from "@/models/SpeechUsage";

export interface SpeechTotals {
  requests: number;
  ttsCharacters: number;
  recognitionSeconds: number;
  pronunciationSeconds: number;
  estimatedCostUsd: number | null;
}

export interface SpeechReport {
  ratesConfigured: boolean;
  summary: SpeechTotals & { activeUsers: number };
  byUser: (SpeechTotals & {
    userId: string;
    username: string;
    displayName: string;
    roleLabel: string;
    schoolName: string | null;
  })[];
  bySchool: (SpeechTotals & { key: string; label: string })[];
  bySubject: (SpeechTotals & { key: string; label: string })[];
}

interface Bucket {
  _id: { userId: string; subject: string | null; operation: string };
  requests: number;
  characters: number;
  audioSeconds: number;
  username: string | null;
  displayName: string | null;
  role: string | null;
  schoolId: string | null;
  schoolName: string | null;
}

type Raw = Omit<SpeechTotals, "estimatedCostUsd">;
const zero = (): Raw => ({ requests: 0, ttsCharacters: 0, recognitionSeconds: 0, pronunciationSeconds: 0 });

function add(into: Raw, b: Bucket) {
  into.requests += b.requests;
  if (b._id.operation === "tts") into.ttsCharacters += b.characters;
  else if (b._id.operation === "recognize") into.recognitionSeconds += b.audioSeconds;
  else if (b._id.operation === "pronunciation") into.pronunciationSeconds += b.audioSeconds;
}

const withCost = <T extends Raw>(t: T): T & { estimatedCostUsd: number | null } => ({
  ...t,
  recognitionSeconds: Math.round(t.recognitionSeconds * 10) / 10,
  pronunciationSeconds: Math.round(t.pronunciationSeconds * 10) / 10,
  estimatedCostUsd: estimateSpeechCost(t),
});

const byTotal = (a: Raw, b: Raw) =>
  b.ttsCharacters / 1000 + b.recognitionSeconds + b.pronunciationSeconds -
  (a.ttsCharacters / 1000 + a.recognitionSeconds + a.pronunciationSeconds);

export function emptySpeechReport(): SpeechReport {
  return {
    ratesConfigured: speechRatesConfigured(),
    summary: { ...withCost(zero()), activeUsers: 0 },
    byUser: [],
    bySchool: [],
    bySubject: [],
  };
}

/**
 * Speech totals for the admin usage report, with the same date, school,
 * subject, role and user filters as the token report. Speech belongs only to
 * the custom-tools topic, so any other topic filter gives an empty report.
 */
export async function buildSpeechReport(
  filters: UsageFilters,
  directory: Map<string, UserInfo>,
  opts: { userLimit?: number } = {},
): Promise<SpeechReport> {
  if (filters.topic && filters.topic !== CUSTOM_TOOLS_TOPIC) return emptySpeechReport();
  const match = await buildUsageMatch({ ...filters, topic: null }, directory);
  const buckets = await SpeechUsage.aggregate<Bucket>([
    { $match: match },
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: { userId: "$userId", subject: "$subject", operation: "$operation" },
        requests: { $sum: 1 },
        characters: { $sum: { $ifNull: ["$characters", 0] } },
        audioSeconds: { $sum: { $ifNull: ["$audioSeconds", 0] } },
        username: { $first: "$username" },
        displayName: { $first: "$displayName" },
        role: { $first: "$role" },
        schoolId: { $first: "$schoolId" },
        schoolName: { $first: "$schoolName" },
      },
    },
  ]);

  const summary = zero();
  const users = new Map<string, Raw & { userId: string; username: string; displayName: string; roleLabel: string; schoolName: string | null }>();
  const schools = new Map<string, Raw & { key: string; label: string }>();
  const subjects = new Map<string, Raw & { key: string; label: string }>();

  for (const b of buckets) {
    add(summary, b);
    // School attribution follows the token report: the user's current school,
    // the school stored on the record for a deleted user.
    const info = directory.get(b._id.userId);
    const schoolId = info ? info.schoolId : (b.schoolId ?? null);
    const schoolName = info ? info.schoolName : (b.schoolName ?? null);
    const role = info?.role ?? b.role ?? "";

    let u = users.get(b._id.userId);
    if (!u) {
      u = {
        ...zero(),
        userId: b._id.userId,
        username: info?.username ?? b.username ?? "",
        displayName: info?.displayName ?? b.displayName ?? "",
        roleLabel: ROLE_LABELS[role] ?? role,
        schoolName,
      };
      users.set(b._id.userId, u);
    }
    add(u, b);

    const schoolKey = schoolId ?? NO_SCHOOL;
    let s = schools.get(schoolKey);
    if (!s) {
      s = { ...zero(), key: schoolKey, label: schoolName ?? "未綁定學校" };
      schools.set(schoolKey, s);
    }
    add(s, b);

    const subjectKey = b._id.subject ?? "unknown";
    let sub = subjects.get(subjectKey);
    if (!sub) {
      sub = { ...zero(), key: subjectKey, label: SUBJECT_LABELS[subjectKey] ?? subjectKey };
      subjects.set(subjectKey, sub);
    }
    add(sub, b);
  }

  const userLimit = opts.userLimit ?? 200;
  return {
    ratesConfigured: speechRatesConfigured(),
    summary: { ...withCost(summary), activeUsers: users.size },
    byUser: [...users.values()].sort(byTotal).slice(0, userLimit).map(withCost),
    bySchool: [...schools.values()].sort(byTotal).map(withCost),
    bySubject: [...subjects.values()].sort(byTotal).map(withCost),
  };
}
