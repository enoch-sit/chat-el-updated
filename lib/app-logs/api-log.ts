import "server-only";
import { after } from "next/server";
import type { AppViewer } from "@/lib/custom-tools-policy";
import { connectDB } from "@/lib/mongodb";
import type { SessionPayload } from "@/lib/session";
import { resolveUsageIdentity } from "@/lib/token-usage";
import type { ApiLogActor, ApiLogBody, ApiLogDoc } from "@/lib/app-logs/api-log-record";
import type { LogWindowCounts } from "@/lib/app-logs/types";
import { foldLogWindowCounts, logWindowMatch, type GroupedCount } from "@/lib/app-logs/window-counts";
import { AppApiLog } from "@/models/AppApiLog";
import { AppCustomLog } from "@/models/AppCustomLog";

/**
 * The API log recorder: one record per authorized speech outcome and per
 * management event, written inside after() so it never delays a response.
 * Failures log only the kind, operation and app id.
 */

export function sessionActor(session: SessionPayload): ApiLogActor {
  return {
    userId: session.userId,
    role: session.role,
    schoolId: session.schoolId ?? null,
    username: session.username,
    displayName: session.displayName ?? null,
  };
}

export function viewerActor(viewer: AppViewer): ApiLogActor {
  return { userId: viewer.userId, role: viewer.role, schoolId: viewer.schoolId };
}

/**
 * The live identity of the actor: resolveUsageIdentity (the helper
 * SpeechUsage and TokenUsage use) re-reads displayName, role and school from
 * the User, falling back to what the actor carries.
 */
async function actorIdentity(actor: ApiLogActor) {
  const session = {
    userId: actor.userId,
    username: actor.username ?? "",
    role: actor.role,
    displayName: actor.displayName ?? "",
    schoolId: actor.schoolId,
    schoolName: null,
    subjects: [],
    expiresAt: new Date(0),
  } as unknown as SessionPayload;
  return resolveUsageIdentity(session);
}

/** Writes one record. Never throws. */
export async function recordApiLog(body: ApiLogBody, actor: ApiLogActor): Promise<void> {
  try {
    await connectDB();
    const identity = await actorIdentity(actor);
    const doc: ApiLogDoc = {
      ...body,
      userId: actor.userId,
      displayName: identity.displayName,
      role: identity.role,
      schoolId: identity.schoolId,
    };
    await AppApiLog.create(doc);
  } catch {
    console.error("[app-api-log] Failed to record", { kind: body.kind, operation: body.operation, appId: body.appId });
  }
}

/** Runs `task` after the response; outside a request scope it starts detached. Never throws. */
function defer(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    void task().catch(() => undefined);
  }
}

/** Schedules recordApiLog with after(). Never throws. */
export function deferApiLog(body: ApiLogBody, actor: ApiLogActor): void {
  defer(() => recordApiLog(body, actor));
}

/** Deletes an app's API and custom log rows after the response. Never throws. */
export function deleteAppLogs(appId: string): void {
  defer(async () => {
    try {
      await connectDB();
      await Promise.all([AppApiLog.deleteMany({ appId }), AppCustomLog.deleteMany({ appId })]);
    } catch {
      console.error("[app-logs] Failed to delete logs", { appId });
    }
  });
}

/** 7-day counts per app: one aggregation per log collection. */
export async function logWindowCounts(appIds: string[], now: Date): Promise<Map<string, LogWindowCounts>> {
  if (appIds.length === 0) return new Map();
  await connectDB();
  const match = logWindowMatch(appIds, now);
  const [apiRows, customRows] = await Promise.all([
    AppApiLog.aggregate<GroupedCount>([
      { $match: match },
      {
        $group: {
          _id: "$appId",
          total: { $sum: 1 },
          errors: { $sum: { $cond: [{ $eq: ["$ok", false] }, 1, 0] } },
        },
      },
    ]),
    AppCustomLog.aggregate<GroupedCount>([
      { $match: match },
      {
        $group: {
          _id: "$appId",
          total: { $sum: 1 },
          errors: { $sum: { $cond: [{ $eq: ["$level", "error"] }, 1, 0] } },
        },
      },
    ]),
  ]);
  return foldLogWindowCounts(apiRows, customRows, appIds);
}
