// Fakes for the log ingest checks. No checks of its own.
import { jsonError } from "@/lib/custom-tools";
import type { AppViewer } from "@/lib/custom-tools-policy";
import type { CustomLogDoc, LogIngestDeps } from "@/lib/app-logs/ingest-handler";
import { DEFAULT_SHARE_POLICY, type SchoolSharePolicy } from "@/lib/share-control";
import type { SessionPayload } from "@/lib/session";
import type { RateLimitDecision } from "@/lib/speech/rate-limit-core";
import { USERS, viewerOf } from "./fakes";

export const LOG_APP_ID = "ee0000000000000000000042";

export function sessionOf(v: AppViewer): SessionPayload {
  return {
    userId: v.userId,
    username: `u-${v.userId.slice(-4)}`,
    role: v.role,
    displayName: "Session Name",
    schoolId: v.schoolId,
    schoolName: null,
    subjects: v.subjects,
    expiresAt: new Date(Date.now() + 3600_000),
  } as SessionPayload;
}

export interface IngestOptions {
  session?: boolean;
  viewerOk?: boolean;
  rate?: RateLimitDecision;
  readable?: boolean;
  customLoggingEnabled?: boolean;
  ownerPolicy?: SchoolSharePolicy;
  callerPolicy?: SchoolSharePolicy | null;
  viewer?: AppViewer;
}

export function makeIngestDeps(o: IngestOptions = {}) {
  const viewer = o.viewer ?? viewerOf(USERS.S1!);
  const written: CustomLogDoc[] = [];
  const calls: string[] = [];
  const deps: LogIngestDeps = {
    session: async () => (o.session === false ? null : sessionOf(viewer)),
    resolveViewer: async () =>
      o.viewerOk === false
        ? { ok: false, response: jsonError("此帳戶已停用", 403, "forbidden") }
        : { ok: true, viewer },
    rateLimit: async () => {
      calls.push("rate");
      return o.rate ?? { allowed: true };
    },
    loadApp: async () => {
      calls.push("load");
      if (o.readable === false) return { ok: false, response: jsonError("Not found", 404, "not_found") };
      return {
        ok: true,
        appId: LOG_APP_ID,
        subject: "science",
        customLoggingEnabled: o.customLoggingEnabled ?? true,
        ownerPolicy: o.ownerPolicy ?? { ...DEFAULT_SHARE_POLICY },
        callerPolicy: o.callerPolicy === undefined ? { ...DEFAULT_SHARE_POLICY } : o.callerPolicy,
      };
    },
    write: async (r) => {
      calls.push("write");
      written.push(r);
    },
    identity: async () => ({ displayName: "Live Name", role: viewer.role, schoolId: viewer.schoolId, schoolName: "School" }),
    now: () => 1_000_000,
  };
  return { deps, written, calls, viewer };
}

export function ingestRequest(
  body: string,
  opts: { bearer?: boolean; contentType?: string | null; declaredLength?: number } = {},
): Request {
  const headers: Record<string, string> = {};
  if (opts.contentType !== null) headers["Content-Type"] = opts.contentType ?? "application/json";
  if (opts.bearer) headers.Authorization = "Bearer tok";
  if (opts.declaredLength !== undefined) headers["Content-Length"] = String(opts.declaredLength);
  return new Request(`http://localhost/api/custom-tools/${LOG_APP_ID}/logs`, { method: "POST", headers, body });
}
