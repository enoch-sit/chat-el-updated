import { jsonError } from "@/lib/custom-tools";
import { handleSpeechStatus } from "@/lib/speech/handlers";
import { speechDeps } from "@/lib/speech/service";

export const runtime = "nodejs";

/**
 * GET /api/speech/status: whether speech is available, plus locales, voices and limits.
 * Cookie session only; the logic lives in lib/speech/handlers.ts and the
 * wiring in lib/speech/service.ts.
 */
export async function GET(req: Request) {
  try {
    return await handleSpeechStatus(req, await speechDeps());
  } catch (error) {
    // Name only: a message could carry request data.
    console.error("[speech/status] GET error:", error instanceof Error ? error.name : "unknown");
    return jsonError("Internal error", 500, "internal");
  }
}
