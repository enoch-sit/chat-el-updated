// Normalize Azure short-audio responses into the documented result shapes.
// Scores may be flat on NBest[0] or nested under PronunciationAssessment;
// both are accepted.

export type WordErrorType = "None" | "Omission" | "Insertion" | "Mispronunciation";

export interface AssessWord {
  word: string;
  accuracyScore: number;
  errorType: WordErrorType;
}

export interface AssessScores {
  recognizedText: string;
  accuracyScore: number;
  fluencyScore: number;
  completenessScore: number;
  pronunciationScore: number;
  words: AssessWord[];
}

export const MAX_WORDS = 200;
const NO_MATCH = new Set(["NoMatch", "InitialSilenceTimeout", "BabbleTimeout"]);
const ERROR_TYPES: readonly WordErrorType[] = ["None", "Omission", "Insertion", "Mispronunciation"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** Finite number clamped to [0, 100], else 0. */
export function clampScore(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.min(100, Math.max(0, v));
}

export function normalizeErrorType(v: unknown): WordErrorType {
  return typeof v === "string" && (ERROR_TYPES as readonly string[]).includes(v) ? (v as WordErrorType) : "None";
}

function firstBest(raw: Obj): Obj | null {
  const nbest = raw.NBest;
  return Array.isArray(nbest) && isObj(nbest[0]) ? nbest[0] : null;
}

function displayText(raw: Obj): string {
  if (typeof raw.DisplayText === "string") return raw.DisplayText;
  const n = firstBest(raw);
  if (n && typeof n.Display === "string") return n.Display;
  return "";
}

export function normalizeRecognition(
  raw: unknown,
): { status: "ok"; text: string } | { status: "noMatch" } | { status: "error" } {
  if (!isObj(raw) || typeof raw.RecognitionStatus !== "string") return { status: "error" };
  if (raw.RecognitionStatus === "Success") return { status: "ok", text: displayText(raw) };
  if (NO_MATCH.has(raw.RecognitionStatus)) return { status: "noMatch" };
  return { status: "error" };
}

export function normalizePronunciation(
  raw: unknown,
): { status: "ok"; result: AssessScores } | { status: "noMatch" } | { status: "error" } {
  const rec = normalizeRecognition(raw);
  if (rec.status !== "ok") return rec;
  const n = firstBest(raw as Obj) ?? {};
  const pa = isObj(n.PronunciationAssessment) ? n.PronunciationAssessment : n;
  const rawWords = Array.isArray(n.Words) ? n.Words : [];
  const words: AssessWord[] = [];
  for (const w of rawWords) {
    if (words.length >= MAX_WORDS) break;
    const wo = isObj(w) ? w : {};
    const wpa = isObj(wo.PronunciationAssessment) ? wo.PronunciationAssessment : wo;
    words.push({
      word: typeof wo.Word === "string" ? wo.Word : String(wo.Word ?? ""),
      accuracyScore: clampScore(wpa.AccuracyScore),
      errorType: normalizeErrorType(wpa.ErrorType),
    });
  }
  return {
    status: "ok",
    result: {
      recognizedText: rec.text,
      accuracyScore: clampScore(pa.AccuracyScore),
      fluencyScore: clampScore(pa.FluencyScore),
      completenessScore: clampScore(pa.CompletenessScore),
      pronunciationScore: clampScore(pa.PronScore),
      words,
    },
  };
}
