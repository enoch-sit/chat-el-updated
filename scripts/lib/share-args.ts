/**
 * Builds the MCP tool call for `upload-html share`. Pure, so a check can run it.
 *
 *   --students <on|off> [--classes <id,id>] [--colleagues <on|off>]
 *   --paused <on|off> --starts <iso|none> --ends <iso|none>
 *   --speech <on|off> --logging <on|off>
 *
 * The old rule stays: --classes and --colleagues need --students. The five
 * newer flags work alone, and then sharedWithStudents is not sent. No change
 * flag at all shows the current sharing.
 */

export class ShareArgsError extends Error {}

export const SHARE_VALUE_FLAGS = ["students", "classes", "colleagues", "paused", "starts", "ends", "speech", "logging"] as const;

function onOff(values: Record<string, string | undefined>, key: string): boolean | undefined {
  const raw = values[key];
  if (raw === undefined) return undefined;
  const value = raw.trim().toLowerCase();
  if (value === "on" || value === "true") return true;
  if (value === "off" || value === "false") return false;
  throw new ShareArgsError(`--${key} must be on or off.`);
}

function isoOrNone(values: Record<string, string | undefined>, key: string): string | null | undefined {
  const raw = values[key];
  if (raw === undefined) return undefined;
  const value = raw.trim();
  if (value.toLowerCase() === "none") return null;
  if (!value) throw new ShareArgsError(`--${key} needs an ISO 8601 time or none.`);
  return value;
}

const splitList = (raw: string) =>
  raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export function buildShareCliArgs(
  id: string,
  values: Record<string, string | undefined>,
): { tool: "get_html_app_sharing" | "share_html_app"; args: Record<string, unknown> } {
  const students = onOff(values, "students");
  const colleagues = onOff(values, "colleagues");
  const extra: Record<string, unknown> = {};
  const paused = onOff(values, "paused");
  if (paused !== undefined) extra.paused = paused;
  const startsAt = isoOrNone(values, "starts");
  if (startsAt !== undefined) extra.startsAt = startsAt;
  const endsAt = isoOrNone(values, "ends");
  if (endsAt !== undefined) extra.endsAt = endsAt;
  const speech = onOff(values, "speech");
  if (speech !== undefined) extra.speechEnabled = speech;
  const logging = onOff(values, "logging");
  if (logging !== undefined) extra.customLoggingEnabled = logging;

  if (students === undefined) {
    if (values.classes !== undefined || colleagues !== undefined) {
      throw new ShareArgsError("share needs --students on or off when --classes or --colleagues is given.");
    }
    if (Object.keys(extra).length === 0) return { tool: "get_html_app_sharing", args: { id } };
    return { tool: "share_html_app", args: { id, ...extra } };
  }
  const args: Record<string, unknown> = { id, sharedWithStudents: students };
  if (values.classes !== undefined) args.classIds = splitList(values.classes);
  if (colleagues !== undefined) args.sharedWithColleagues = colleagues;
  return { tool: "share_html_app", args: { ...args, ...extra } };
}
