/**
 * createMcpServer options that filter tools by the caller's role, read from
 * McpToolContext. Spread into createMcpServer by app/api/mcp/route.ts and the
 * stdio server.
 *
 * Pure module: relative imports only.
 */
import type { McpServerOptions } from "./server";
import type { McpToolContext } from "./tools/html-upload";

export const roleFilterOptions: Pick<McpServerOptions<McpToolContext>, "visibleTools" | "describeCaller"> = {
  visibleTools: (ctx) => (ctx.allowedTools ? ctx.allowedTools() : Promise.resolve(null)),
  describeCaller: (ctx) => ctx.role ?? "",
};
