/**
 * The subject-app (老師自訂工具) tools, defined once for every transport:
 *
 *   list_html_app_subjects, list_html_apps, get_html_app, create_html_app,
 *   generate_html_app, update_html_app, delete_html_app, get_html_app_sharing,
 *   share_html_app, get_html_app_assignments, assign_html_app
 *
 * This module owns the names, schemas, annotations and argument *shape*
 * checks, plus the route table of the /api/custom-tools API. It decides no
 * access: who may see or change what is lib/custom-tools-policy.ts, applied by
 * the server on every call. The stdio server and the CLI reach the API over
 * HTTP with the user's cookie (appsBackend + an ApiCaller); the remote
 * endpoint calls the same service functions in process
 * (lib/mcp/server-html-apps.ts).
 *
 * Pure module: relative imports only, no server-only / next / mongoose, so
 * tsx scripts can import it.
 */

import { CUSTOM_TOOL_COLORS, CUSTOM_TOOL_ICONS } from "../../custom-tools";
import { SUBJECTS } from "../../subjects";
import { SPEECH_MCP_CREATE_NOTE, SPEECH_MCP_GENERATE_NOTE, SPEECH_SHARE_NOTE } from "../../speech/prompt";
import { LOG_MCP_NOTE } from "../../app-logs/prompt";
import { buildShareHtmlAppBody } from "../share-html-app-body";
import { ToolError, isObject, type ToolDefinition } from "../protocol";
import type { ToolHandler } from "../server";
import { REMOTE_FILE_PATH_ERROR, normalizeHtml, type HtmlUploadToolOptions } from "./html-upload";

export type ApiMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** One request to the /api/custom-tools API. `path` starts with /api/. */
export interface ApiCall {
  method: ApiMethod;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
}

/** Sends one ApiCall; resolves with the JSON body or throws ToolError (see unwrapApiResponse). */
export type ApiCaller = (call: ApiCall) => Promise<Record<string, unknown>>;

type Result = Promise<Record<string, unknown>>;

/** What the app tools need from a transport. Every method acts as the signed-in user. */
export interface HtmlAppsBackend {
  listSubjects(): Result;
  list(subject?: string): Result;
  get(id: string): Result;
  create(input: Record<string, unknown>): Result;
  generate(input: Record<string, unknown>): Result;
  update(id: string, fields: Record<string, unknown>): Result;
  remove(id: string): Result;
  getSharing(id: string): Result;
  share(id: string, input: Record<string, unknown>): Result;
  getAssignments(id: string): Result;
  assign(id: string, assignments: unknown[]): Result;
}

const BASE = "/api/custom-tools";
const appPath = (id: string, suffix = "") => `${BASE}/${encodeURIComponent(id)}${suffix}`;

/** The route table: each backend method as one call to the app's API. */
export function appsBackend(call: ApiCaller): HtmlAppsBackend {
  return {
    listSubjects: () => call({ method: "GET", path: `${BASE}/subjects` }),
    list: (subject) =>
      call(subject === undefined ? { method: "GET", path: BASE } : { method: "GET", path: BASE, query: { subject } }),
    get: (id) => call({ method: "GET", path: appPath(id) }),
    create: (input) => call({ method: "POST", path: BASE, body: input }),
    generate: (input) => call({ method: "POST", path: `${BASE}/generate`, body: { ...input, stream: false } }),
    update: (id, fields) => call({ method: "PATCH", path: appPath(id), body: fields }),
    remove: (id) => call({ method: "DELETE", path: appPath(id) }),
    getSharing: (id) => call({ method: "GET", path: appPath(id, "/share") }),
    share: (id, input) => call({ method: "PATCH", path: appPath(id, "/share"), body: input }),
    getAssignments: (id) => call({ method: "GET", path: appPath(id, "/assignments") }),
    assign: (id, assignments) => call({ method: "PUT", path: appPath(id, "/assignments"), body: { assignments } }),
  };
}

/**
 * An API response as a tool result: the JSON object on 2xx, otherwise a
 * ToolError carrying the HTTP status and the API's `code`.
 */
export async function unwrapApiResponse(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (res.ok) {
    if (isObject(body)) return body;
    throw new ToolError("Unexpected response from the app", res.status);
  }
  const data = isObject(body) ? body : {};
  let message = typeof data.error === "string" ? data.error : text.slice(0, 300) || `HTTP ${res.status}`;
  if (Array.isArray(data.invalid) && data.invalid.length > 0) {
    const targets = data.invalid.map((t) => {
      const entry = isObject(t) ? t : {};
      return `${String(entry.kind ?? "")}:${String(entry.id ?? "")}`;
    });
    message += `: ${targets.join(", ")}`;
  }
  throw new ToolError(message, res.status, typeof data.code === "string" ? data.code : undefined);
}

export const HTML_APPS_INSTRUCTIONS =
  "Manages subject HTML apps (老師自訂工具) as the signed-in user. Call list_html_app_subjects first to see " +
  "where you may create apps, then create_html_app (your HTML) or generate_html_app (AI). Access is decided " +
  "by the server per account: admins can do everything, creators manage their own apps, teachers need the " +
  "subject's 老師自訂工具 topic open. List and get results carry permissions and source; a refused call " +
  "comes back as an error with the HTTP status and code (e.g. 403 topic_closed, 404 not_found).";

const SUBJECT_VALUES: string[] = SUBJECTS.map((s) => s.value);
const ACCESS_NOTE =
  "Access is decided by the server for your account: admins can use every app, creators manage their own, " +
  "and teachers need the subject's 老師自訂工具 topic open for their school.";

// ---------------------------------------------------------------- argument shape checks

function requiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (value === undefined || value === null) throw new ToolError(`${key} is required.`);
  if (typeof value !== "string") throw new ToolError(`${key} must be a string.`);
  const trimmed = value.trim();
  if (!trimmed) throw new ToolError(`${key} is required.`);
  return trimmed;
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new ToolError(`${key} must be a string.`);
  return value;
}

function optionalBoolean(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new ToolError(`${key} must be true or false.`);
  return value;
}

/** Copy the optional string fields that are present. */
function pickStrings(args: Record<string, unknown>, keys: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) {
    const value = optionalString(args, key);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

const idInput = {
  type: "object",
  properties: { id: { type: "string", description: "App id (from list_html_apps)." } },
  required: ["id"],
} as const;

const permissionsSchema = {
  type: "object",
  description: "What you may do with this app.",
  properties: {
    canRead: { type: "boolean" },
    canEdit: { type: "boolean" },
    canDelete: { type: "boolean" },
    canShare: { type: "boolean" },
    canAssign: { type: "boolean" },
  },
};

const summaryProps = {
  id: { type: "string" },
  subject: { type: "string" },
  title: { type: "string" },
  sub: { type: "string" },
  group: { type: "string" },
  icon: { type: "string" },
  iconBg: { type: "string" },
  sharedWithStudents: { type: "boolean" },
  sharedWithColleagues: { type: "boolean" },
  ownerId: { type: "string" },
  ownerName: { type: "string" },
  source: { type: "string", enum: ["own", "admin", "assigned", "shared"], description: "Why you can see it." },
  permissions: permissionsSchema,
  updatedAt: { type: "string" },
};

const itemSchema = {
  type: "object",
  description: "The app with its HTML, permissions and source.",
  properties: { ...summaryProps, html: { type: "string" } },
};

const itemOutput = { type: "object", properties: { item: itemSchema }, required: ["item"] };

/** The share-control fields both share tools return (all optional in the schema). */
const SHARE_CONTROL_OUTPUT = {
  sharePaused: { type: "boolean" },
  shareStartsAt: { type: ["string", "null"] },
  shareEndsAt: { type: ["string", "null"] },
  speechEnabled: { type: "boolean" },
  customLoggingEnabled: { type: "boolean" },
  shareState: { type: "string", enum: ["private", "paused", "scheduled", "expired", "active"] },
  policyRestricted: { type: "boolean" },
  sharePolicy: { type: "object" },
  effectiveAudience: { type: "object" },
};

const assignmentsOutput = {
  type: "object",
  properties: {
    assignments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string" },
          id: { type: "string" },
          roles: { type: "array", items: { type: "string" } },
          label: { type: "string" },
          schoolName: { type: "string" },
          missing: { type: "boolean" },
        },
      },
    },
    warnings: { type: "array", items: { type: "string" } },
  },
  required: ["assignments", "warnings"],
};

const fieldProps = {
  sub: { type: "string", description: "Short description." },
  group: { type: "string", description: "Group name in the sidebar; empty means 未分類." },
  icon: { type: "string", enum: [...CUSTOM_TOOL_ICONS] },
  iconBg: { type: "string", enum: [...CUSTOM_TOOL_COLORS] },
};

function annotations(title: string, readOnly: boolean, destructive: boolean, idempotent: boolean) {
  return {
    title,
    readOnlyHint: readOnly,
    destructiveHint: destructive,
    idempotentHint: idempotent,
    openWorldHint: false,
  };
}

function tool(
  name: string,
  title: string,
  description: string,
  inputSchema: Record<string, unknown>,
  outputSchema: Record<string, unknown>,
  hints: [readOnly: boolean, destructive: boolean, idempotent: boolean],
): ToolDefinition {
  return { name, title, description, inputSchema, outputSchema, annotations: annotations(title, ...hints) };
}

type AppsContext = { htmlApps: HtmlAppsBackend };

export function htmlAppsTools(options: HtmlUploadToolOptions): ToolHandler<AppsContext>[] {
  const local = typeof options.readLocalFile === "function";

  const sourceProps: Record<string, unknown> = local
    ? {
        filePath: { type: "string", description: "Absolute path to a local .html or .htm file." },
        html: { type: "string", description: "The HTML itself. Use instead of filePath." },
      }
    : { html: { type: "string", description: "The HTML page itself." } };

  /** The page from html or (stdio only) filePath; undefined when neither is given. */
  function resolveHtml(args: Record<string, unknown>): string | undefined {
    const filePath = optionalString(args, "filePath");
    const html = optionalString(args, "html");
    if (filePath !== undefined && !local) throw new ToolError(REMOTE_FILE_PATH_ERROR);
    if (filePath !== undefined && html !== undefined) {
      throw new ToolError("Give either a file path or html, not both.");
    }
    if (filePath !== undefined) {
      const file = options.readLocalFile!(filePath);
      return normalizeHtml(file.bytes, file.filename).html;
    }
    return html;
  }

  const handlers: ToolHandler<AppsContext>[] = [
    {
      definition: tool(
        "list_html_app_subjects",
        "List subjects for HTML apps",
        "List every subject with whether you can view and create HTML apps (老師自訂工具) in it. " +
          `Call this first. ${ACCESS_NOTE}`,
        { type: "object", properties: {} },
        {
          type: "object",
          properties: {
            items: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  subject: { type: "string" },
                  label: { type: "string" },
                  canView: { type: "boolean" },
                  canCreate: { type: "boolean" },
                },
              },
            },
          },
          required: ["items"],
        },
        [true, false, true],
      ),
      call: (_args, ctx) => ctx.htmlApps.listSubjects(),
    },
    {
      definition: tool(
        "list_html_apps",
        "List HTML apps",
        "List the HTML apps you can see in one subject, or in all of them. Each summary carries " +
          `permissions (what you may do) and source (own, admin, assigned or shared); no HTML. ${ACCESS_NOTE}`,
        {
          type: "object",
          properties: {
            subject: { type: "string", enum: [...SUBJECT_VALUES, "all"], description: "Default math." },
          },
        },
        {
          type: "object",
          properties: { items: { type: "array", items: { type: "object", properties: summaryProps } } },
          required: ["items"],
        },
        [true, false, true],
      ),
      call: (args, ctx) => ctx.htmlApps.list(optionalString(args, "subject")),
    },
    {
      definition: tool(
        "get_html_app",
        "Get an HTML app",
        `Get one HTML app with its HTML, permissions and source. An app you cannot see is reported as not found. ${ACCESS_NOTE}`,
        idInput,
        itemOutput,
        [true, false, true],
      ),
      call: (args, ctx) => ctx.htmlApps.get(requiredString(args, "id")),
    },
    {
      definition: tool(
        "create_html_app",
        "Create an HTML app",
        "Create an HTML app in a subject from your own HTML. Admins and teachers; a teacher needs the subject's " +
          "老師自訂工具 topic open. Saved private to you; share it with share_html_app." +
          (local ? " Pass filePath for a local file or html for the page itself." : " Pass the page in html.") +
          ` ${SPEECH_MCP_CREATE_NOTE} ${LOG_MCP_NOTE}`,
        {
          type: "object",
          properties: {
            subject: { type: "string", enum: SUBJECT_VALUES },
            title: { type: "string" },
            ...sourceProps,
            ...fieldProps,
          },
          required: ["subject", "title"],
        },
        itemOutput,
        [false, false, false],
      ),
      async call(args, ctx) {
        const subject = requiredString(args, "subject");
        const title = requiredString(args, "title");
        const html = resolveHtml(args);
        if (html === undefined) {
          throw new ToolError(local ? "Give a file path or html." : "Give the page in html.");
        }
        return ctx.htmlApps.create({ subject, title, html, ...pickStrings(args, ["sub", "group", "icon", "iconBg"]) });
      },
    },
    {
      definition: tool(
        "generate_html_app",
        "Generate an HTML app with AI",
        "Generate an HTML app from a prompt with AI, in a subject (default math). With save true the result is " +
          "stored as a new app, or replaces the HTML of toolId (an app you may edit). Without save only the HTML is " +
          `returned. ${SPEECH_MCP_GENERATE_NOTE} ${LOG_MCP_NOTE} To deploy the app to pupils, save it and call share_html_app. ${ACCESS_NOTE}`,
        {
          type: "object",
          properties: {
            prompt: { type: "string", description: "What the app should do." },
            subject: { type: "string", enum: SUBJECT_VALUES },
            toolId: { type: "string", description: "Existing app to revise (optional)." },
            currentHtml: { type: "string", description: "HTML to revise instead of the stored one (optional)." },
            save: { type: "boolean", description: "Store the result. Default false." },
            title: { type: "string" },
            locale: { type: "string", enum: ["zh-Hant", "en"] },
          },
          required: ["prompt"],
        },
        {
          type: "object",
          properties: { title: { type: "string" }, html: { type: "string" }, item: itemSchema },
          required: ["title", "html"],
        },
        [false, true, false],
      ),
      async call(args, ctx) {
        const prompt = requiredString(args, "prompt");
        const save = optionalBoolean(args, "save");
        return ctx.htmlApps.generate({
          prompt,
          ...pickStrings(args, ["subject", "toolId", "currentHtml", "title", "locale"]),
          ...(save === undefined ? {} : { save }),
        });
      },
    },
    {
      definition: tool(
        "update_html_app",
        "Update an HTML app",
        "Change an app's title, description, group, icon, colour or HTML. Needs edit permission " +
          `(admins, or the creator). ${ACCESS_NOTE}`,
        {
          type: "object",
          properties: {
            id: { type: "string" },
            title: { type: "string" },
            ...sourceProps,
            ...fieldProps,
          },
          required: ["id"],
        },
        itemOutput,
        [false, true, true],
      ),
      async call(args, ctx) {
        const id = requiredString(args, "id");
        const fields: Record<string, unknown> = pickStrings(args, ["title", "sub", "group", "icon", "iconBg"]);
        const html = resolveHtml(args);
        if (html !== undefined) fields.html = html;
        if (Object.keys(fields).length === 0) {
          throw new ToolError("Nothing to update: give title, sub, group, icon, iconBg or html.");
        }
        return ctx.htmlApps.update(id, fields);
      },
    },
    {
      definition: tool(
        "delete_html_app",
        "Delete an HTML app",
        `Delete an app permanently. Needs delete permission (admins, or the creator). ${ACCESS_NOTE}`,
        idInput,
        {
          type: "object",
          properties: { id: { type: "string" }, deleted: { type: "boolean" } },
          required: ["id", "deleted"],
        },
        [false, true, true],
      ),
      call: (args, ctx) => ctx.htmlApps.remove(requiredString(args, "id")),
    },
    {
      definition: tool(
        "get_html_app_sharing",
        "Get an HTML app's sharing",
        "Show who an app is shared with: the creator's classes, the selected classes, whether pupils and " +
          "colleagues can see it, the pause / time window / speech / logging controls, the share state " +
          "(private, paused, scheduled, expired, active) and the creator's school share policy. Needs share " +
          `permission (admins, or the creator). ${ACCESS_NOTE}`,
        idInput,
        {
          type: "object",
          properties: {
            classes: { type: "array", items: { type: "object" } },
            selectedClassIds: { type: "array", items: { type: "string" } },
            sharedWithStudents: { type: "boolean" },
            sharedWithColleagues: { type: "boolean" },
            ...SHARE_CONTROL_OUTPUT,
          },
          required: ["classes", "selectedClassIds", "sharedWithStudents", "sharedWithColleagues"],
        },
        [true, false, true],
      ),
      call: (args, ctx) => ctx.htmlApps.getSharing(requiredString(args, "id")),
    },
    {
      definition: tool(
        "share_html_app",
        "Share an HTML app",
        "Share an app with pupils in some of the creator's classes and/or with colleagues at the creator's " +
          "school, or stop sharing; pause sharing (keeps the classes), limit it to a time window (startsAt " +
          "inclusive, endsAt exclusive, ISO 8601 with Z or an offset, null clears), and switch speech or custom " +
          "logging for pupils and colleagues. Only the fields you give change; give at least one. classIds is " +
          "required when sharedWithStudents is true. The school's share policy may refuse turning an option on " +
          `(policy_restricted). Needs share permission (admins, or the creator). ${SPEECH_SHARE_NOTE} ${ACCESS_NOTE}`,
        {
          type: "object",
          properties: {
            id: { type: "string" },
            sharedWithStudents: { type: "boolean" },
            classIds: { type: "array", items: { type: "string" }, description: "Class ids from get_html_app_sharing." },
            sharedWithColleagues: { type: "boolean" },
            paused: { type: "boolean", description: "Pause sharing without losing the chosen classes." },
            startsAt: { type: ["string", "null"], description: "ISO 8601 with Z or an offset; null clears." },
            endsAt: { type: ["string", "null"], description: "ISO 8601 with Z or an offset, in the future; null clears." },
            speechEnabled: { type: "boolean", description: "False turns speech off for pupils and colleagues." },
            customLoggingEnabled: { type: "boolean", description: "False stops storing window.ChatElLog events." },
          },
          required: ["id"],
        },
        {
          type: "object",
          properties: {
            id: { type: "string" },
            sharedWithStudents: { type: "boolean" },
            sharedClassIds: { type: "array", items: { type: "string" } },
            sharedWithColleagues: { type: "boolean" },
            ...SHARE_CONTROL_OUTPUT,
          },
          required: ["id", "sharedWithStudents", "sharedClassIds", "sharedWithColleagues"],
        },
        [false, true, true],
      ),
      async call(args, ctx) {
        const id = requiredString(args, "id");
        return ctx.htmlApps.share(id, buildShareHtmlAppBody(args));
      },
    },
    {
      definition: tool(
        "get_html_app_assignments",
        "Get an HTML app's assignments",
        "Show the users, classes and schools an app is assigned to, with labels and warnings (for example a " +
          `school that has not opened the subject). Admins only. ${ACCESS_NOTE}`,
        idInput,
        assignmentsOutput,
        [true, false, true],
      ),
      call: (args, ctx) => ctx.htmlApps.getAssignments(requiredString(args, "id")),
    },
    {
      definition: tool(
        "assign_html_app",
        "Assign an HTML app",
        "Replace the list of users, classes and schools an app is assigned to (an empty list removes every " +
          "assignment). roles limits a class or school target to teachers and/or students (default both). " +
          `Admins only. ${ACCESS_NOTE}`,
        {
          type: "object",
          properties: {
            id: { type: "string" },
            assignments: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  kind: { type: "string", enum: ["user", "class", "school"] },
                  id: { type: "string" },
                  roles: { type: "array", items: { type: "string", enum: ["teacher", "student"] } },
                },
                required: ["kind", "id"],
              },
            },
          },
          required: ["id", "assignments"],
        },
        assignmentsOutput,
        [false, true, true],
      ),
      async call(args, ctx) {
        const id = requiredString(args, "id");
        const assignments = args.assignments;
        if (!Array.isArray(assignments) || !assignments.every((a) => isObject(a))) {
          throw new ToolError("assignments must be a list of { kind, id, roles? } objects.");
        }
        return ctx.htmlApps.assign(id, assignments);
      },
    },
  ];
  return handlers;
}
