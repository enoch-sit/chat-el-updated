import { jsonError } from "@/lib/custom-tools";
import { handleSpeechTts } from "@/lib/speech/handlers";
import { speechDeps } from "@/lib/speech/service";

export const runtime = "nodejs";

/**
 * POST /api/speech/tts { text, locale, voice?, rate?, appId | subject } -> audio/mpeg.
 * Cookie session only; the logic lives in lib/speech/handlers.ts and the
 * wiring in lib/speech/service.ts.
 */
export async function POST(req: Request) {
  try {
    return await handleSpeechTts(req, await speechDeps());
  } catch (error) {
    // Name only: a message could carry request data.
    console.error("[speech/tts] POST error:", error instanceof Error ? error.name : "unknown");
    return jsonError("Internal error", 500, "internal");
  }
}
