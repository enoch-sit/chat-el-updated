import "server-only";
import { after } from "next/server";
import { buildSpeechApiLog } from "@/lib/app-logs/api-log-record";
import { deferApiLog, sessionActor } from "@/lib/app-logs/api-log";
import { loadAppForViewer, resolveAppViewer } from "@/lib/custom-tools-server";
import { resolveShareControls } from "@/lib/share-control";
import { getSession } from "@/lib/session";
import { createSpeechClient } from "@/lib/speech/azure-client";
import { getSpeechConfig } from "@/lib/speech/config";
import type { SpeechDeps } from "@/lib/speech/handlers";
import { checkSpeechQuota } from "@/lib/speech/quota";
import { mongoRateLimiter } from "@/lib/speech/rate-limit";
import { recordSpeechUsage } from "@/lib/speech/usage";

/**
 * The real dependencies of the /api/speech/* handlers. The session is read
 * here, before any after() callback is scheduled, so the usage callback does
 * not depend on the request.
 */
export async function speechDeps(): Promise<SpeechDeps> {
  const session = await getSession().catch(() => null);
  const config = getSpeechConfig();
  return {
    config: () => config,
    session: async () => session,
    resolveViewer: resolveAppViewer,
    async loadReadableApp(viewer, appId) {
      // The same loader as GET /api/custom-tools/[id]: a malformed, missing or
      // unreadable id is one 404, passed through unchanged.
      const r = await loadAppForViewer(viewer, appId);
      return r.ok
        ? {
            ok: true,
            subject: r.doc.subject ?? "math",
            speechEnabled: resolveShareControls(r.doc).speechEnabled,
            canEdit: r.perms.canEdit,
          }
        : { ok: false, response: r.response };
    },
    rateLimit: mongoRateLimiter,
    quota: checkSpeechQuota,
    client: createSpeechClient(config, fetch),
    recordUsage(input) {
      if (!session) return;
      after(() => recordSpeechUsage(session, input));
    },
    recordApiLog(input) {
      if (!session) return;
      deferApiLog(buildSpeechApiLog(input), sessionActor(session));
    },
    now: () => Date.now(),
  };
}
