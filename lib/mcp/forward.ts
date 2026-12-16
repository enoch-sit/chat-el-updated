/**
 * Tool handlers that forward every call to a remote MCP endpoint (token mode
 * of the stdio server and the CLI, see scripts/lib/mcp-remote.ts).
 *
 * Each forwarding handler keeps the local handler's definition, so the stdio
 * server still advertises filePath. A filePath is read here, on the client,
 * and sent as html; every other check runs once, on the server, in the same
 * tool code.
 *
 * Pure module: relative imports only.
 */

import { ToolError } from "./protocol";
import type { ToolHandler } from "./server";
import { REMOTE_FILE_PATH_ERROR, normalizeHtml, type HtmlUploadToolOptions } from "./tools/html-upload";

export type RemoteToolCall = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export function forwardingTools<Ctx>(
  local: ToolHandler<Ctx>[],
  callTool: RemoteToolCall,
  readLocalFile?: HtmlUploadToolOptions["readLocalFile"],
): ToolHandler<Ctx>[] {
  return local.map(({ definition }) => ({
    definition,
    async call(args) {
      const copy: Record<string, unknown> = { ...args };
      const filePath = copy.filePath;
      if (typeof filePath === "string") {
        if (!readLocalFile) throw new ToolError(REMOTE_FILE_PATH_ERROR);
        if (copy.html !== undefined) throw new ToolError("Give either a file path or html, not both.");
        const file = readLocalFile(filePath);
        copy.html = normalizeHtml(file.bytes, file.filename).html;
        delete copy.filePath;
        if (definition.name === "upload_html_material" && typeof copy.filename !== "string") {
          copy.filename = file.filename;
        }
      }
      return callTool(definition.name, copy);
    },
  }));
}
