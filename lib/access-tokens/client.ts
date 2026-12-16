/**
 * Browser-side helpers shared by the access-token pages. Only type imports
 * from ./service: ../mcp/tokens pulls in node:crypto and must stay out of
 * the client bundle. ../mcp/tool-access is pure and safe to import.
 */
import type { AdminTokenItem, LimitInfo, OwnerSummary, TokenItem } from "./service";
import { TOOL_ROLES, toolsForRole, type McpRole } from "../mcp/tool-access";
import { basePath } from "../utils";

export type { AdminTokenItem, LimitInfo, OwnerSummary, TokenItem, McpRole };

// Mirrors TOKEN_EXPIRY_DAYS / DEFAULT_EXPIRY_DAYS in lib/mcp/tokens.ts, which
// cannot be imported here because it pulls in node:crypto.
export const EXPIRY_OPTIONS = [7, 30, 90, 365] as const;
export const DEFAULT_EXPIRY = 90;
export const ENV_VAR = "CHAT_EL_MCP_TOKEN";

export type ApiResult<T> =
  | { kind: "ok"; status: number; data: T }
  | { kind: "signedOut" }
  | { kind: "error"; status: number; code?: string; message: string; data?: unknown };

/** Fetch `${basePath}${path}` and classify the answer. Never logs bodies. */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(`${basePath}${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "manual",
      ...init,
    });
  } catch {
    return { kind: "error", status: 0, message: "網絡錯誤，請稍後再試" };
  }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    return { kind: "signedOut" };
  }
  const body = (await res.json().catch(() => null)) as unknown;
  if (res.ok) return { kind: "ok", status: res.status, data: body as T };
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  return {
    kind: "error",
    status: res.status,
    code: typeof record?.code === "string" ? record.code : undefined,
    message: typeof record?.error === "string" ? record.error : `請求失敗 (${res.status})`,
    data: body,
  };
}

export function mcpEndpoint(origin: string): string {
  return `${origin}${basePath}/api/mcp`;
}

export type Snippet = { key: string; label: string; text: string };

export function buildSnippets(origin: string): Snippet[] {
  const endpoint = mcpEndpoint(origin);
  const kiro = {
    mcpServers: {
      "chat-el": { url: endpoint, headers: { Authorization: "Bearer ${CHAT_EL_MCP_TOKEN}" } },
    },
  };
  const cursor = {
    mcpServers: {
      "chat-el": { url: endpoint, headers: { Authorization: "Bearer ${env:CHAT_EL_MCP_TOKEN}" } },
    },
  };
  const gemini = {
    mcpServers: {
      "chat-el": { httpUrl: endpoint, headers: { Authorization: "Bearer $CHAT_EL_MCP_TOKEN" } },
    },
  };

  const baseUrl = `${origin}${basePath}`;
  let local = false;
  try {
    const host = new URL(origin).hostname;
    local = host === "localhost" || host === "127.0.0.1";
  } catch {
    local = false;
  }
  const command = "npm run upload:html -- list --subject math";
  const bash = [
    "# bash / zsh",
    `export CHAT_EL_BASE_URL="${baseUrl}"`,
    ...(local ? [] : ["export CHAT_EL_ALLOW_REMOTE=1"]),
    `export ${ENV_VAR}="<paste your token>"`,
    command,
  ];
  const powershell = [
    "# PowerShell",
    `$env:CHAT_EL_BASE_URL = "${baseUrl}"`,
    ...(local ? [] : ['$env:CHAT_EL_ALLOW_REMOTE = "1"']),
    `$env:${ENV_VAR} = "<paste your token>"`,
    command,
  ];

  return [
    { key: "kiro", label: "Kiro · ~/.kiro/settings/mcp.json", text: JSON.stringify(kiro, null, 2) },
    { key: "cursor", label: "Cursor · ~/.cursor/mcp.json", text: JSON.stringify(cursor, null, 2) },
    { key: "gemini", label: "Gemini CLI · ~/.gemini/settings.json", text: JSON.stringify(gemini, null, 2) },
    { key: "cli", label: "CLI · chat-el upload-html", text: [...bash, "", ...powershell].join("\n") },
  ];
}

/** Short descriptions of every tool in TOOL_ROLES. */
export const TOOL_LABELS: Record<string, { "zh-Hant": string; en: string }> = {
  list_html_app_subjects: { "zh-Hant": "列出各科目及你可否查看或建立 HTML 應用", en: "List subjects and whether you can view or create HTML apps" },
  list_html_apps: { "zh-Hant": "列出你可查看的 HTML 應用", en: "List the HTML apps you can see" },
  get_html_app: { "zh-Hant": "讀取一個 HTML 應用的內容與權限", en: "Get one HTML app with its HTML and permissions" },
  create_html_app: { "zh-Hant": "以你的 HTML 建立 HTML 應用", en: "Create an HTML app from your own HTML" },
  generate_html_app: { "zh-Hant": "以 AI 按提示生成 HTML 應用", en: "Generate an HTML app from a prompt with AI" },
  update_html_app: { "zh-Hant": "修改 HTML 應用的標題、描述或 HTML", en: "Change an app's title, description or HTML" },
  delete_html_app: { "zh-Hant": "永久刪除 HTML 應用", en: "Delete an HTML app permanently" },
  get_html_app_sharing: { "zh-Hant": "查看 HTML 應用的分享對象", en: "Show who an app is shared with" },
  share_html_app: { "zh-Hant": "與班別學生或同校同事分享 HTML 應用", en: "Share an app with classes or colleagues" },
  get_html_app_assignments: { "zh-Hant": "查看 HTML 應用指派給哪些用戶、班別及學校", en: "Show the users, classes and schools an app is assigned to" },
  assign_html_app: { "zh-Hant": "設定 HTML 應用的指派對象", en: "Set the users, classes and schools an app is assigned to" },
  upload_html_material: { "zh-Hant": "上載 HTML 學習材料到材料庫", en: "Add an HTML page to the learning-material pool" },
  upload_html_diagram: { "zh-Hant": "將 HTML 頁面儲存為圖解", en: "Save an HTML page as a 圖解 (AI diagram)" },
};

/** Tool names the role can see, in TOOL_ROLES order. */
export function toolListFor(role: McpRole): string[] {
  const visible = toolsForRole(role);
  return Object.keys(TOOL_ROLES).filter((name) => visible.has(name));
}

export function formatDateTime(iso: string | null, locale: string, never: string): string {
  return iso ? new Date(iso).toLocaleString(locale === "en" ? "en-GB" : "zh-HK") : never;
}
