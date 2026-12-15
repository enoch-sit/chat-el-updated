import "server-only";
import { resolveAppViewerForUser } from "@/lib/custom-tools-server";
import {
  createApp,
  deleteApp,
  generateAppDeps,
  getApp,
  getAppAssignments,
  getAppSharing,
  listApps,
  listSubjects,
  replaceAppAssignments,
  updateApp,
  updateAppSharing,
  usageSessionFor,
} from "@/lib/custom-tools-service";
import type { AppViewer } from "@/lib/custom-tools-policy";
import { handleGenerateApp } from "@/lib/html-app-generation";
import { unwrapApiResponse, type HtmlAppsBackend } from "./tools/html-apps";

/**
 * In-process app backend for the remote MCP endpoint, acting as the token's
 * owner. Each call re-reads the owner's access from the database and runs the
 * same service functions as the /api/custom-tools routes, so the remote tools
 * get exactly the web UI's answers (status, body and code).
 */
export function serverHtmlAppsBackend(userId: string): HtmlAppsBackend {
  async function run(fn: (viewer: AppViewer) => Promise<Response>): Promise<Record<string, unknown>> {
    const resolved = await resolveAppViewerForUser(userId);
    if (!resolved.ok) return unwrapApiResponse(resolved.response);
    return unwrapApiResponse(await fn(resolved.viewer));
  }

  return {
    listSubjects: () => run((viewer) => listSubjects(viewer)),
    list: (subject) => run((viewer) => listApps(viewer, subject ?? null)),
    get: (id) => run((viewer) => getApp(viewer, id)),
    create: (input) => run((viewer) => createApp(viewer, input)),
    update: (id, fields) => run((viewer) => updateApp(viewer, id, fields)),
    remove: (id) => run((viewer) => deleteApp(viewer, id)),
    getSharing: (id) => run((viewer) => getAppSharing(viewer, id)),
    share: (id, input) => run((viewer) => updateAppSharing(viewer, id, input)),
    getAssignments: (id) => run((viewer) => getAppAssignments(viewer, id)),
    assign: (id, assignments) => run((viewer) => replaceAppAssignments(viewer, id, { assignments })),
    async generate(input) {
      const session = await usageSessionFor(userId);
      const req = new Request("http://localhost/api/custom-tools/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, stream: false }),
      });
      return unwrapApiResponse(
        await handleGenerateApp(req, generateAppDeps({ resolveViewer: () => resolveAppViewerForUser(userId), session })),
      );
    },
  };
}
