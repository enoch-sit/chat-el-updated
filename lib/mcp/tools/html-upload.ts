/**
 * The two HTML upload tools, defined once for every transport:
 *
 *   - upload_html_diagram  saves a 圖解 (teachers, math:ai-diagram open)
 *   - upload_html_material adds to the learning-material pool (admins)
 *
 * This module owns the names, schemas, annotations and argument validation.
 * What a call actually does is the transport's backend (HtmlUploadBackend):
 * the stdio server posts to the app's routes with the user's cookie, the
 * remote endpoint calls the server-side services in process.
 *
 * Pure module: relative imports only, no server-only / next / mongoose, so
 * tsx scripts can import it.
 */

import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "../../upload-limits";
import { ToolError, type ToolDefinition } from "../protocol";
import type { ToolHandler } from "../server";
import type { HtmlAppsBackend } from "./html-apps";

export const MATERIAL_AUDIENCES = ["teacher", "student", "both"] as const;
export type MaterialAudience = (typeof MATERIAL_AUDIENCES)[number];

export interface DiagramSaveResult {
  toolKey: string;
  title: string;
  sharedWithStudents: boolean;
  updatedAt: string;
}

export interface HtmlUploadBackend {
  saveDiagram(input: { title: string; html: string; toolKey?: string }): Promise<DiagramSaveResult>;
  addMaterial(input: {
    title: string;
    subject: string;
    audience: MaterialAudience;
    description: string;
    filename: string;
    bytes: Uint8Array;
  }): Promise<Record<string, unknown>>;
}

/** Per-call context handed to every tool. Later tool modules add fields. */
export interface McpToolContext {
  htmlUpload: HtmlUploadBackend;
  htmlApps: HtmlAppsBackend;
  /** Tools the caller's role may see (lib/mcp/role-filter.ts); absent or null means all. */
  allowedTools?(): Promise<ReadonlySet<string> | null>;
  /** Caller's role, for the "Tool not available" message. */
  role?: string;
}

export interface HtmlUploadToolOptions {
  /** stdio only. Present: schemas include filePath and this reads it. Absent: filePath is refused. */
  readLocalFile?(filePath: string): { bytes: Uint8Array; filename: string };
}

export const HTML_UPLOAD_INSTRUCTIONS =
  "Uploads HTML pages into the chat-el web app as the signed-in user: " +
  "upload_html_diagram saves a 圖解 (teachers), upload_html_material adds to the learning-material pool (admins).";

export const REMOTE_FILE_PATH_ERROR = "filePath is not supported by the remote server; pass the page in html";

const MAX_TITLE = 200;
const MAX_FILENAME = 255;
const MAX_TOOL_KEY = 100;
const MAX_SUBJECT = 32;
const MAX_DESCRIPTION = 2000;

function hasHtmlExtension(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower.endsWith(".html") || lower.endsWith(".htm");
}

/**
 * Checks shared by every source of HTML: not empty, within the upload limit,
 * a file name ending in .html/.htm (default page.html).
 */
export function normalizeHtml(
  bytes: Uint8Array,
  filename: string | undefined,
): { html: string; bytes: Uint8Array; filename: string } {
  if (bytes.length === 0) throw new ToolError("The HTML is empty.");
  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw new ToolError(`HTML is larger than the ${MAX_UPLOAD_LABEL} upload limit.`, 413);
  }
  let name = filename?.trim() || "page.html";
  if (!hasHtmlExtension(name)) name += ".html";
  // ignoreBOM keeps a leading BOM in the text, like Buffer#toString did.
  const html = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  return { html, bytes, filename: name };
}

/** String argument, or undefined for anything else (non-strings count as absent). */
function optString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

function requiredText(args: Record<string, unknown>, key: string, max: number, missing: string): string {
  const value = optString(args, key)?.trim();
  if (!value) throw new ToolError(missing);
  if (value.length > max) throw new ToolError(`${key} is too long (max ${max})`);
  return value;
}

function optionalText(args: Record<string, unknown>, key: string, max: number): string | undefined {
  const value = optString(args, key)?.trim();
  if (!value) return undefined;
  if (value.length > max) throw new ToolError(`${key} is too long (max ${max})`);
  return value;
}

export function htmlUploadTools(options: HtmlUploadToolOptions): ToolHandler<McpToolContext>[] {
  const local = typeof options.readLocalFile === "function";

  const sourceProps: Record<string, unknown> = local
    ? {
        filePath: { type: "string", description: "Absolute path to a local .html or .htm file." },
        html: { type: "string", description: "The HTML itself. Use instead of filePath." },
        filename: { type: "string", description: "File name to store (optional)." },
      }
    : {
        html: { type: "string", description: "The HTML page itself." },
        filename: { type: "string", description: "File name to store (optional)." },
      };

  /** Resolve the page from html or (stdio only) filePath, then apply the shared checks. */
  function resolveSource(args: Record<string, unknown>) {
    const filePath = optString(args, "filePath");
    const html = optString(args, "html");
    const rawName = optString(args, "filename")?.trim();
    if (rawName && rawName.length > MAX_FILENAME) {
      throw new ToolError(`filename is too long (max ${MAX_FILENAME})`);
    }
    // Basename only: a stored name never carries a client path.
    const filename = rawName ? rawName.split(/[\\/]/).pop() || undefined : undefined;

    if (filePath !== undefined && !local) throw new ToolError(REMOTE_FILE_PATH_ERROR);
    if (filePath !== undefined && html !== undefined) {
      throw new ToolError("Give either a file path or html, not both.");
    }
    if (filePath !== undefined) {
      const file = options.readLocalFile!(filePath);
      return normalizeHtml(file.bytes, filename ?? file.filename);
    }
    if (html === undefined) {
      throw new ToolError(local ? "Give a file path or html to upload." : "Give the page in html.");
    }
    return normalizeHtml(new TextEncoder().encode(html), filename);
  }

  const diagramDefinition: ToolDefinition = {
    name: "upload_html_diagram",
    title: "Upload HTML as 圖解",
    description:
      "Save an HTML page as a 圖解 (AI diagram) as the signed-in user. Teacher accounts only; " +
      "the school must have math:ai-diagram open. Saved private; share it from the web UI. " +
      "Pass toolKey to replace one of your own existing 圖解.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        toolKey: { type: "string", description: "Existing toolKey to replace (optional)." },
        ...sourceProps,
      },
      required: ["title"],
    },
    outputSchema: {
      type: "object",
      properties: {
        toolKey: { type: "string" },
        title: { type: "string" },
        sharedWithStudents: { type: "boolean" },
        updatedAt: { type: "string", description: "ISO 8601 timestamp." },
      },
      required: ["toolKey", "title", "sharedWithStudents", "updatedAt"],
    },
    annotations: {
      title: "Upload HTML as 圖解",
      readOnlyHint: false,
      // Passing toolKey overwrites an existing 圖解.
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  };

  const materialDefinition: ToolDefinition = {
    name: "upload_html_material",
    title: "Upload HTML learning material",
    description:
      "Add an HTML page to the learning-material pool (GridFS) as the signed-in user. " +
      "Admin accounts only. Assign it to template groups from the admin UI.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        subject: { type: "string", description: "Subject key, e.g. english or math." },
        audience: { type: "string", enum: [...MATERIAL_AUDIENCES], description: "Default both." },
        description: { type: "string" },
        ...sourceProps,
      },
      required: ["title", "subject"],
    },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        subject: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        audience: { type: "string", enum: [...MATERIAL_AUDIENCES] },
        kind: { type: "string", enum: ["file", "link"] },
        filename: { type: "string" },
        url: { type: "string" },
        openInNewWindow: { type: "boolean" },
        contentType: { type: "string" },
        size: { type: "number" },
        createdAt: { type: "string" },
      },
      required: ["id", "subject", "title"],
    },
    annotations: {
      title: "Upload HTML learning material",
      readOnlyHint: false,
      // Always adds a new record; never changes or removes existing ones.
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  };

  return [
    {
      definition: diagramDefinition,
      async call(args, ctx) {
        const title = requiredText(args, "title", MAX_TITLE, "A title is required.");
        const toolKey = optionalText(args, "toolKey", MAX_TOOL_KEY);
        const { html } = resolveSource(args);
        return ctx.htmlUpload.saveDiagram(toolKey ? { title, html, toolKey } : { title, html });
      },
    },
    {
      definition: materialDefinition,
      async call(args, ctx) {
        const title = requiredText(args, "title", MAX_TITLE, "A title is required.");
        const subject = requiredText(args, "subject", MAX_SUBJECT, "A subject is required.");
        const audience = optString(args, "audience")?.trim() || "both";
        if (!(MATERIAL_AUDIENCES as readonly string[]).includes(audience)) {
          throw new ToolError(`audience must be one of: ${MATERIAL_AUDIENCES.join(", ")}`);
        }
        const description = optionalText(args, "description", MAX_DESCRIPTION) ?? "";
        const { bytes, filename } = resolveSource(args);
        return ctx.htmlUpload.addMaterial({
          title,
          subject,
          audience: audience as MaterialAudience,
          description,
          filename,
          bytes,
        });
      },
    },
  ];
}
