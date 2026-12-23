/**
 * The request body MCP share_html_app sends to PATCH /api/custom-tools/[id]/share.
 * Pure module with relative imports, like lib/mcp/tools/html-apps.ts.
 *
 * Each present field is shape-checked and copied as is; an old-style call
 * (sharedWithStudents, classIds, sharedWithColleagues) produces exactly the
 * body it always did. A call with none of the share fields is a tool error.
 */
import { ToolError } from "./protocol";

export const SHARE_TOOL_FIELDS = [
  "sharedWithStudents",
  "classIds",
  "sharedWithColleagues",
  "paused",
  "startsAt",
  "endsAt",
  "speechEnabled",
  "customLoggingEnabled",
] as const;

export const NO_SHARE_FIELD_ERROR =
  "Give at least one of sharedWithStudents, classIds, sharedWithColleagues, paused, startsAt, endsAt, speechEnabled, customLoggingEnabled.";

function bool(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new ToolError(`${key} must be true or false.`);
  return value;
}

function time(args: Record<string, unknown>, key: string): string | null | undefined {
  if (!(key in args) || args[key] === undefined) return undefined;
  const value = args[key];
  if (value === null) return null;
  if (typeof value !== "string") throw new ToolError(`${key} must be an ISO 8601 date-time string or null.`);
  return value;
}

export function buildShareHtmlAppBody(args: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const students = bool(args, "sharedWithStudents");
  if (students !== undefined) body.sharedWithStudents = students;
  const classIds = args.classIds;
  if (classIds !== undefined && classIds !== null) {
    if (!Array.isArray(classIds) || !classIds.every((c) => typeof c === "string")) {
      throw new ToolError("classIds must be a list of strings.");
    }
    body.classIds = classIds;
  }
  const colleagues = bool(args, "sharedWithColleagues");
  if (colleagues !== undefined) body.sharedWithColleagues = colleagues;
  for (const key of ["paused", "speechEnabled", "customLoggingEnabled"] as const) {
    const v = bool(args, key);
    if (v !== undefined) body[key] = v;
  }
  for (const key of ["startsAt", "endsAt"] as const) {
    const v = time(args, key);
    if (v !== undefined) body[key] = v;
  }
  if (Object.keys(body).length === 0) throw new ToolError(NO_SHARE_FIELD_ERROR);
  return body;
}
