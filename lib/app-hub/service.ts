import "server-only";
import { colleagueTeachers, loadOwners, resolveAppViewer, SUMMARY_FIELDS } from "@/lib/custom-tools-server";
import { readFilter, type AppViewer } from "@/lib/custom-tools-policy";
import { connectDB } from "@/lib/mongodb";
import { getSession } from "@/lib/session";
import { loadSharePolicy } from "@/lib/share-control-server";
import { logWindowCounts } from "@/lib/app-logs/api-log";
import { buildHubResponse, classifyHubDocs, hubOwnIds, type HubDoc, type HubOwner } from "@/lib/app-hub/build";
import type { HubDeps } from "@/lib/app-hub/handler";
import type { HubResponse } from "@/lib/app-hub/types";
import { CustomTool } from "@/models/CustomTool";

/**
 * Every app the teacher may read, across all five subjects: the same
 * readFilter + permissionsFor as GET /api/custom-tools?subject=all, at one
 * `now`, plus 7-day log counts for the teacher's own apps (one aggregation
 * per log collection). No HTML is read.
 */
export async function listHubApps(viewer: AppViewer, now: Date): Promise<HubResponse> {
  await connectDB();
  const [colleagues, policy] = await Promise.all([colleagueTeachers(viewer.schoolId), loadSharePolicy(viewer.schoolId)]);
  const filter = readFilter(
    viewer,
    "all",
    { colleagueTeacherIds: colleagues.ids, colleagueTeacherClassIds: colleagues.classIds, sharePolicy: policy },
    now,
  );
  if (!filter) return { mine: [], shared: [], now: now.toISOString() };
  const docs = await CustomTool.find(filter)
    .sort({ subject: 1, group: 1, title: 1 })
    .select(SUMMARY_FIELDS)
    .lean<HubDoc[]>();
  const owners = await loadOwners(
    docs.map((d) => d.userId),
    { withSchoolNames: false },
  );
  const hubOwners = new Map<string, HubOwner>(
    [...owners.entries()].map(([id, o]) => [
      id,
      { name: o.name, authorSchoolId: o.authorSchoolId, classIds: o.classIds, sharePolicy: o.sharePolicy },
    ]),
  );
  const classified = classifyHubDocs(viewer, docs, hubOwners, now);
  const counts = await logWindowCounts(hubOwnIds(classified), now);
  return buildHubResponse({ classified, callerPolicy: viewer.schoolId ? policy : null, counts, now });
}

export async function hubDeps(): Promise<HubDeps> {
  const session = await getSession().catch(() => null);
  return {
    session: async () => session,
    resolveViewer: resolveAppViewer,
    listHubApps,
    now: () => Date.now(),
  };
}
