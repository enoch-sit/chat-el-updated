import { after } from "next/server";
import {
  jsonError,
  loadAppForViewer,
  loadOwners,
  ownerOf,
  resolveAppViewer,
  toAppRecord,
  toItem,
  type LeanTool,
} from "@/lib/custom-tools-server";
import { accessSource, permissionsFor, type AppViewer } from "@/lib/custom-tools-policy";
import { CUSTOM_TOOL_DEFAULT_COLOR, CUSTOM_TOOL_DEFAULT_ICON } from "@/lib/custom-tools";
import { handleGenerateApp } from "@/lib/html-app-generation";
import { HTML_GEN_DEPLOYMENT, htmlGenModel } from "@/lib/html-generation-core";
import { getLocale } from "@/lib/i18n/server";
import { getSession } from "@/lib/session";
import { recordTokenUsage } from "@/lib/token-usage";
import { CustomTool } from "@/models/CustomTool";

export const runtime = "nodejs";

/** The caller's item view of a stored app (permissions, source, owner). */
async function itemFor(viewer: AppViewer, doc: LeanTool) {
  const owners = await loadOwners([doc.userId], { withSchoolNames: viewer.role === "admin" });
  const owner = ownerOf(owners, doc.userId);
  const record = toAppRecord(doc, owner);
  return toItem(doc, permissionsFor(viewer, record), accessSource(viewer, record) ?? "own", owner);
}

/**
 * POST /api/custom-tools/generate
 *   { subject?, prompt, imageData?, currentHtml?, toolId?, save?, stream?, locale?, title? }
 *
 * AI generation of an app for admins and teachers (where the subject's
 * custom-tools topic is open). JSON by default; `stream: true` returns the
 * NDJSON progress stream of /api/generate-html. The logic lives in
 * lib/html-app-generation.ts; this file wires the database, session and Azure.
 */
export async function POST(req: Request) {
  try {
    // Read before after() so the usage callback does not depend on the request.
    const session = await getSession().catch(() => null);

    return await handleGenerateApp(req, {
      resolveViewer: resolveAppViewer,
      model: htmlGenModel,
      getLocale,
      async loadEditableApp(viewer, id) {
        const loaded = await loadAppForViewer(viewer, id);
        if (!loaded.ok) return loaded;
        if (!loaded.perms.canEdit) return { ok: false, response: jsonError("無權修改此應用", 403, "forbidden") };
        return {
          ok: true,
          app: {
            id: String(loaded.doc._id),
            subject: loaded.doc.subject ?? "math",
            title: loaded.doc.title,
            html: loaded.doc.html ?? "",
          },
        };
      },
      async createApp(viewer, fields) {
        const created = await CustomTool.create({
          icon: CUSTOM_TOOL_DEFAULT_ICON,
          iconBg: CUSTOM_TOOL_DEFAULT_COLOR,
          title: fields.title,
          html: fields.html,
          subject: fields.subject,
          userId: viewer.userId,
          sharedWithStudents: false,
          sharedClassIds: [],
          sharedWithColleagues: false,
          assignments: [],
        });
        return itemFor(viewer, created.toObject() as unknown as LeanTool);
      },
      async updateAppHtml(viewer, id, html, title) {
        // loadEditableApp has already checked canEdit for this id.
        const doc = await CustomTool.findByIdAndUpdate(
          id,
          { $set: { html, ...(title ? { title } : {}) } },
          { returnDocument: "after" },
        ).lean<LeanTool | null>();
        if (!doc) throw new Error(`custom tool ${id} disappeared before saving`);
        return itemFor(viewer, doc);
      },
      recordUsage(subject, usage) {
        after(async () => {
          try {
            await recordTokenUsage({
              session,
              subject,
              topic: `html-app-${subject}`,
              modelName: HTML_GEN_DEPLOYMENT,
              endpoint: "/api/custom-tools/generate",
              usage: await usage,
            });
          } catch (error) {
            // A failed generation never produces usage — do not mask the real error.
            console.error("[custom-tools/generate] usage recording skipped:", error);
          }
        });
      },
    });
  } catch (error) {
    console.error("[custom-tools/generate] POST error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
