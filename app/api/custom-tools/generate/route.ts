import { jsonError, resolveAppViewer } from "@/lib/custom-tools-server";
import { generateAppDeps } from "@/lib/custom-tools-service";
import { handleGenerateApp } from "@/lib/html-app-generation";
import { getSession } from "@/lib/session";
export const runtime = "nodejs";
/**
 * POST /api/custom-tools/generate
 *   { subject?, prompt, imageData?, currentHtml?, toolId?, save?, stream?, locale?, title? }
 *
 * AI generation of an app for admins and teachers (where the subject's
 * custom-tools topic is open). JSON by default; `stream: true` returns the
 * NDJSON progress stream of /api/generate-html. The logic lives in
 * lib/html-app-generation.ts; the database, session and Azure wiring in
 * lib/custom-tools-service.ts (generateAppDeps).
 */
export async function POST(req: Request) {
  try {
    // Read before after() so the usage callback does not depend on the request.
    const session = await getSession().catch(() => null);
    return await handleGenerateApp(req, generateAppDeps({ resolveViewer: resolveAppViewer, session }));
  } catch (error) {
    console.error("[custom-tools/generate] POST error:", error);
    return jsonError("Internal error", 500, "internal");
  }
}
