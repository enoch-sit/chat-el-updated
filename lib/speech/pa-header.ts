// The Pronunciation-Assessment request header: base64 of a JSON object.
// Buffer is available in the Node.js route runtime and in tsx.

export interface PronunciationHeaderJson {
  ReferenceText: string;
  GradingSystem: "HundredMark";
  Granularity: "Word";
  Dimension: "Comprehensive";
  EnableMiscue: true;
}

export function buildPronunciationHeader(referenceText: string): string {
  const json: PronunciationHeaderJson = {
    ReferenceText: referenceText,
    GradingSystem: "HundredMark",
    Granularity: "Word",
    Dimension: "Comprehensive",
    EnableMiscue: true,
  };
  return Buffer.from(JSON.stringify(json), "utf8").toString("base64");
}

/** For checks. */
export function decodePronunciationHeader(header: string): unknown {
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
}
