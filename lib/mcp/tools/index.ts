/**
 * Every MCP tool, for every transport: the stdio server passes readLocalFile
 * (filePath allowed), the remote endpoint passes nothing (filePath refused).
 *
 * Pure module: relative imports only.
 */

import type { ToolHandler } from "../server";
import { HTML_APPS_INSTRUCTIONS, htmlAppsTools } from "./html-apps";
import {
  HTML_UPLOAD_INSTRUCTIONS,
  htmlUploadTools,
  type HtmlUploadToolOptions,
  type McpToolContext,
} from "./html-upload";

export function mcpTools(options: HtmlUploadToolOptions): ToolHandler<McpToolContext>[] {
  return [...htmlUploadTools(options), ...htmlAppsTools(options)];
}

export const MCP_INSTRUCTIONS =
  `${HTML_UPLOAD_INSTRUCTIONS} ${HTML_APPS_INSTRUCTIONS}` + " tools/list shows the tools your account's role can use.";
