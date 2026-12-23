import "server-only";
import mongoose from "mongoose";
import { loadAppForViewer, resolveAppViewer } from "@/lib/custom-tools-server";
import { connectDB } from "@/lib/mongodb";
import { getSession } from "@/lib/session";
import { resolveShareControls } from "@/lib/share-control";
import { loadSharePolicy } from "@/lib/share-control-server";
import { resolveUsageIdentity } from "@/lib/token-usage";
import type { LogIngestDeps } from "@/lib/app-logs/ingest-handler";
import { LOG_SORT } from "@/lib/app-logs/pagination";
import { mongoLogRateLimiter } from "@/lib/app-logs/rate-limit";
import type { LogReadDeps } from "@/lib/app-logs/read-handler";
import type { ApiLogItem, CustomLogItem, LogLevel } from "@/lib/app-logs/types";
import { AppApiLog } from "@/models/AppApiLog";
import { AppCustomLog } from "@/models/AppCustomLog";

/**
 * The real dependencies of the custom log routes. The session is read before
 * anything else, as in lib/speech/service.ts.
 */
export async function logIngestDeps(): Promise<LogIngestDeps> {
  const session = await getSession().catch(() => null);
  return {
    session: async () => session,
    resolveViewer: resolveAppViewer,
    rateLimit: mongoLogRateLimiter,
    async loadApp(viewer, id) {
      const r = await loadAppForViewer(viewer, id);
      if (!r.ok) return r;
      return {
        ok: true,
        appId: String(r.doc._id),
        subject: r.doc.subject ?? "math",
        customLoggingEnabled: resolveShareControls(r.doc).customLoggingEnabled,
        ownerPolicy: r.owner.sharePolicy,
        callerPolicy: viewer.schoolId ? await loadSharePolicy(viewer.schoolId) : null,
      };
    },
    async write(record) {
      await connectDB();
      await AppCustomLog.create(record);
    },
    identity: resolveUsageIdentity,
    now: () => Date.now(),
  };
}

type Lean<T> = T & { _id: mongoose.Types.ObjectId; createdAt: Date };

interface LeanApiLog {
  kind: ApiLogItem["kind"];
  operation: string;
  endpoint?: string | null;
  status?: number | null;
  ok: boolean;
  errorCode?: string | null;
  latencyMs?: number | null;
  locale?: string | null;
  characters?: number;
  audioSeconds?: number;
  changes?: Record<string, unknown> | null;
  changedFields?: string[];
  targetCount?: number | null;
  userId: string;
  displayName?: string | null;
  role?: string | null;
  schoolId?: string | null;
}

interface LeanCustomLog {
  level: LogLevel;
  event: string;
  data?: unknown;
  userId: string;
  displayName?: string | null;
  role?: string | null;
  schoolId?: string | null;
}

function toApiItem(d: Lean<LeanApiLog>): ApiLogItem {
  return {
    type: "api",
    id: String(d._id),
    createdAt: new Date(d.createdAt).toISOString(),
    kind: d.kind,
    operation: d.operation,
    endpoint: d.endpoint ?? null,
    status: d.status ?? null,
    ok: !!d.ok,
    errorCode: d.errorCode ?? null,
    latencyMs: d.latencyMs ?? null,
    locale: d.locale ?? null,
    characters: d.characters ?? 0,
    audioSeconds: d.audioSeconds ?? 0,
    changes: d.changes ?? null,
    changedFields: d.changedFields ?? [],
    targetCount: d.targetCount ?? null,
    userId: d.userId,
    displayName: d.displayName ?? null,
    role: d.role ?? null,
    schoolId: d.schoolId ?? null,
  };
}

function toCustomItem(d: Lean<LeanCustomLog>): CustomLogItem {
  return {
    type: "custom",
    id: String(d._id),
    createdAt: new Date(d.createdAt).toISOString(),
    level: d.level,
    event: d.event,
    data: d.data === undefined ? null : d.data,
    userId: d.userId,
    displayName: d.displayName ?? null,
    role: d.role ?? null,
    schoolId: d.schoolId ?? null,
  };
}

export async function logReadDeps(): Promise<LogReadDeps> {
  const session = await getSession().catch(() => null);
  return {
    session: async () => session,
    resolveViewer: resolveAppViewer,
    async loadApp(viewer, id) {
      const r = await loadAppForViewer(viewer, id);
      if (!r.ok) return r;
      return {
        ok: true,
        app: { id: String(r.doc._id), title: r.doc.title, subject: r.doc.subject ?? "math" },
        canEdit: r.perms.canEdit,
        ownerSchoolId: r.owner.schoolId,
      };
    },
    async findApi(filter, limit) {
      await connectDB();
      const rows = await AppApiLog.find(filter).sort(LOG_SORT).limit(limit).lean<Lean<LeanApiLog>[]>();
      return rows.map(toApiItem);
    },
    async findCustom(filter, limit) {
      await connectDB();
      const rows = await AppCustomLog.find(filter).sort(LOG_SORT).limit(limit).lean<Lean<LeanCustomLog>[]>();
      return rows.map(toCustomItem);
    },
    now: () => Date.now(),
    toId: (hex) => new mongoose.Types.ObjectId(hex),
  };
}
