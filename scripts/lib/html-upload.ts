/**
 * Shared client for the CLI (scripts/upload-html.ts) and the MCP server
 * (scripts/mcp-html-upload.ts) that upload HTML pages.
 *
 * This is deliberately a thin HTTP client over the two upload routes that
 * already exist, not a second write path into MongoDB:
 *
 *   - target "diagram"  -> POST /api/html-content
 *       Saved 圖解 (HtmlContent, HTML stored as text). The route allows teachers
 *       only and also needs the math:ai-diagram topic open for their school.
 *   - target "material" -> POST /api/admin/learning-materials (multipart)
 *       Learning-material pool (GridFS bucket learningMaterials). Admin only.
 *
 * Going through the routes means proxy.ts, requireTopicApi, requireAdmin and
 * the role checks run exactly as they do for the web UI. Nobody can upload
 * here who cannot upload in the browser, and the stored records are the same
 * ones the UI reads.
 *
 * Auth is the user's own session cookie, from either:
 *   CHAT_EL_SESSION            the `session` cookie value (needed for EdCity /
 *                              EdConnect accounts, which have no password), or
 *   CHAT_EL_USERNAME/PASSWORD  a local account; signs in via /api/auth/login.
 *
 * Token mode: with CHAT_EL_MCP_TOKEN (a personal access token from
 * /account/access-tokens) the CLI and the stdio server send every tool call to
 * /api/mcp instead (scripts/lib/mcp-remote.ts), and the routes above are not
 * used. Precedence: CHAT_EL_MCP_TOKEN, then CHAT_EL_SESSION, then
 * CHAT_EL_USERNAME/PASSWORD. The token value is never printed.
 *
 * Server: CHAT_EL_BASE_URL (default http://localhost:3000) plus
 * NEXT_PUBLIC_BASE_PATH when the app runs under a base path. Anything other
 * than localhost is refused unless CHAT_EL_ALLOW_REMOTE=1, and a remote URL
 * must be https, so a password or cookie never crosses the network in clear.
 */

import fs from "node:fs";
import path from "node:path";
import { ToolError } from "../../lib/mcp/protocol";
import { TOKEN_PATTERN } from "../../lib/mcp/tokens";
import { MATERIAL_AUDIENCES, normalizeHtml, type MaterialAudience } from "../../lib/mcp/tools/html-upload";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "../../lib/upload-limits";

export type UploadTarget = "diagram" | "material";

export { MATERIAL_AUDIENCES };

const HTML_EXTENSIONS = [".html", ".htm"];

/** A ToolError, so the MCP core reports it as an isError result with its HTTP status. */
export class UploadError extends ToolError {
  constructor(message: string, status?: number) {
    super(message, status);
    this.name = "UploadError";
  }
}

export interface ClientConfig {
  /** Origin + base path, no trailing slash. */
  baseUrl: string;
  /** Personal access token (CHAT_EL_MCP_TOKEN); when set, every call goes to /api/mcp. */
  token?: string;
  session?: string;
  username?: string;
  password?: string;
}

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

/** Read the config from process.env. Call loadEnv() first if .env files should count. */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ClientConfig {
  const raw = (env.CHAT_EL_BASE_URL || "http://localhost:3000").trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UploadError(`CHAT_EL_BASE_URL is not a valid URL: ${raw}`);
  }

  const local = isLocalHost(url.hostname);
  const allowRemote = env.CHAT_EL_ALLOW_REMOTE === "1" || env.CHAT_EL_ALLOW_REMOTE === "true";
  if (!local && !allowRemote) {
    throw new UploadError(
      `Refusing to upload to ${url.origin}: only localhost is allowed by default. ` +
        "Set CHAT_EL_ALLOW_REMOTE=1 to target another server.",
    );
  }
  if (!local && url.protocol !== "https:") {
    throw new UploadError(`Refusing to send credentials to ${url.origin} over plain http. Use https.`);
  }

  const basePath = (env.NEXT_PUBLIC_BASE_PATH || "").trim().replace(/\/+$/, "");
  const pathPart = url.pathname.replace(/\/+$/, "");
  // A base URL that already ends in the base path is not doubled.
  const fullPath = basePath && !pathPart.endsWith(basePath) ? pathPart + basePath : pathPart;

  const token = env.CHAT_EL_MCP_TOKEN?.trim() || undefined;
  // The value is never part of the message: it may be a real (mistyped) secret.
  if (token && !TOKEN_PATTERN.test(token)) {
    throw new UploadError("CHAT_EL_MCP_TOKEN is not a valid access token (expected celpat_ followed by 43 characters).");
  }

  return {
    baseUrl: url.origin + fullPath,
    ...(token ? { token } : {}),
    session: env.CHAT_EL_SESSION?.trim() || undefined,
    username: env.CHAT_EL_USERNAME?.trim() || undefined,
    password: env.CHAT_EL_PASSWORD || undefined,
  };
}

/** The page to upload, from a local .html/.htm file or a string. */
export interface HtmlSource {
  filePath?: string;
  html?: string;
  /** File name to store. Defaults to the file's name, or "page.html". */
  filename?: string;
}

interface LoadedHtml {
  html: string;
  bytes: Buffer;
  filename: string;
}

/**
 * Load and check the HTML. Only .html/.htm files are read, so an MCP client
 * cannot be talked into uploading .env or a key file as a "page".
 */
export function loadHtml(source: HtmlSource): LoadedHtml {
  if (source.filePath && source.html !== undefined) {
    throw new UploadError("Give either a file path or html, not both.");
  }

  let bytes: Buffer;
  let filename: string;

  if (source.filePath) {
    const resolved = path.resolve(source.filePath);
    const ext = path.extname(resolved).toLowerCase();
    if (!HTML_EXTENSIONS.includes(ext)) {
      throw new UploadError(`Only .html or .htm files can be uploaded: ${resolved}`);
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      throw new UploadError(`File not found: ${resolved}`);
    }
    if (!stat.isFile()) throw new UploadError(`Not a file: ${resolved}`);
    if (stat.size > MAX_UPLOAD_BYTES) {
      throw new UploadError(`File is larger than the ${MAX_UPLOAD_LABEL} upload limit: ${resolved}`, 413);
    }
    bytes = fs.readFileSync(resolved);
    filename = source.filename?.trim() || path.basename(resolved);
  } else if (typeof source.html === "string") {
    bytes = Buffer.from(source.html, "utf8");
    filename = source.filename?.trim() || "page.html";
  } else {
    throw new UploadError("Give a file path or html to upload.");
  }

  try {
    const normalized = normalizeHtml(bytes, filename);
    return { html: normalized.html, bytes, filename: normalized.filename };
  } catch (err) {
    // Keep the CLI's `instanceof UploadError` checks working.
    if (err instanceof ToolError && !(err instanceof UploadError)) throw new UploadError(err.message, err.status);
    throw err;
  }
}

function sessionCookieFrom(res: Response): string | null {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const all = headers.getSetCookie?.() ?? [res.headers.get("set-cookie") ?? ""];
  for (const line of all) {
    const match = /(?:^|,\s*)session=([^;]+)/.exec(line);
    if (match) return match[1];
  }
  return null;
}

async function errorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { error?: unknown };
    if (typeof body.error === "string") return body.error;
  } catch {
    // not JSON
  }
  return text.slice(0, 300) || res.statusText || `HTTP ${res.status}`;
}

/**
 * proxy.ts answers a missing or expired cookie with a redirect to /login, so
 * redirects are never followed: a followed redirect would return the login
 * page with status 200 and look like success.
 */
export async function send(config: ClientConfig, route: string, init: RequestInit, cookie?: string): Promise<Response> {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("Cookie", `session=${cookie}`);
  let res: Response;
  try {
    res = await fetch(config.baseUrl + route, { ...init, headers, redirect: "manual" });
  } catch (err) {
    throw new UploadError(
      `Cannot reach ${config.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (res.status >= 300 && res.status < 400) {
    throw new UploadError("Not signed in, or the session has expired. Sign in again.", 401);
  }
  return res;
}

let cachedCookie: string | null = null;

/** The session cookie value to send, signing in once per process if needed. */
export async function getSessionCookie(config: ClientConfig): Promise<string> {
  if (config.session) return config.session;
  if (cachedCookie) return cachedCookie;
  if (!config.username || !config.password) {
    throw new UploadError(
      "No credentials. Set CHAT_EL_SESSION, or CHAT_EL_USERNAME and CHAT_EL_PASSWORD.",
      401,
    );
  }

  const res = await send(config, "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: config.username, password: config.password }),
  });
  if (!res.ok) throw new UploadError(`Sign-in failed: ${await errorMessage(res)}`, res.status);

  const cookie = sessionCookieFrom(res);
  if (!cookie) throw new UploadError("Sign-in succeeded but no session cookie came back.");
  cachedCookie = cookie;
  return cookie;
}

export interface DiagramUpload {
  title: string;
  source: HtmlSource;
  /** Existing toolKey of your own 圖解 to replace. Omit to create a new one. */
  toolKey?: string;
}

export interface DiagramResult {
  toolKey: string;
  title: string;
  sharedWithStudents: boolean;
  updatedAt: string;
}

/** Save an HTML page as a 圖解 via POST /api/html-content (teachers only). */
export async function uploadDiagram(config: ClientConfig, input: DiagramUpload): Promise<DiagramResult> {
  const title = input.title?.trim();
  if (!title) throw new UploadError("A title is required.");
  const { html } = loadHtml(input.source);
  return postDiagram(config, { title, html, toolKey: input.toolKey });
}

/** POST an already validated page to /api/html-content with the user's session. */
export async function postDiagram(
  config: ClientConfig,
  input: { title: string; html: string; toolKey?: string },
): Promise<DiagramResult> {
  const cookie = await getSessionCookie(config);

  const body: Record<string, unknown> = { title: input.title, html: input.html };
  if (input.toolKey?.trim()) body.toolKey = input.toolKey.trim();

  const res = await send(
    config,
    "/api/html-content",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    cookie,
  );
  if (!res.ok) throw new UploadError(await errorMessage(res), res.status);
  return (await res.json()) as DiagramResult;
}

export interface MaterialUpload {
  title: string;
  subject: string;
  source: HtmlSource;
  description?: string;
  audience?: string;
}

/** Add an HTML page to the learning-material pool (admins only). */
export async function uploadMaterial(
  config: ClientConfig,
  input: MaterialUpload,
): Promise<Record<string, unknown>> {
  const title = input.title?.trim();
  const subject = input.subject?.trim();
  if (!title) throw new UploadError("A title is required.");
  if (!subject) throw new UploadError("A subject is required.");
  const audience = (input.audience || "both").trim();
  if (!(MATERIAL_AUDIENCES as readonly string[]).includes(audience)) {
    throw new UploadError(`audience must be one of: ${MATERIAL_AUDIENCES.join(", ")}`);
  }

  const { bytes, filename } = loadHtml(input.source);
  return postMaterial(config, {
    title,
    subject,
    audience: audience as MaterialAudience,
    description: input.description?.trim() ?? "",
    filename,
    bytes,
  });
}

/** POST an already validated page to /api/admin/learning-materials with the user's session. */
export async function postMaterial(
  config: ClientConfig,
  input: {
    title: string;
    subject: string;
    audience: MaterialAudience;
    description: string;
    filename: string;
    bytes: Uint8Array;
  },
): Promise<Record<string, unknown>> {
  const cookie = await getSessionCookie(config);

  // Same multipart fields the admin page sends; the route validates them again.
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(input.bytes)], { type: "text/html" }), input.filename);
  form.set("subject", input.subject);
  form.set("title", input.title);
  form.set("description", input.description);
  form.set("audience", input.audience);

  const res = await send(config, "/api/admin/learning-materials", { method: "POST", body: form }, cookie);
  if (!res.ok) throw new UploadError(await errorMessage(res), res.status);
  return (await res.json()) as Record<string, unknown>;
}
