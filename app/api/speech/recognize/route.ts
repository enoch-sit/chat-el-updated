import { jsonError } from "@/lib/custom-tools";
import { handleSpeechRecognize } from "@/lib/speech/handlers";
import { speechDeps } from "@/lib/speech/service";

export const runtime = "nodejs";

/**
 * POST /api/speech/recognize (multipart: audio WAV, locale, appId | subject) -> { text, durationSeconds, noMatch? }.
 * Cookie session only; the logic lives in lib/speech/handlers.ts and the
 * wiring in lib/speech/service.ts.
 */
export async function POST(req: Request) {
  try {
    return await handleSpeechRecognize(req, await speechDeps());
  } catch (error) {
    // Name only: a message could carry request data.
    console.error("[speech/recognize] POST error:", error instanceof Error ? error.name : "unknown");
    return jsonError("Internal error", 500, "internal");
  }
}
