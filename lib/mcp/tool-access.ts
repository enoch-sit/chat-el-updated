/**
 * Which account roles see each MCP tool: "the roles for which the tool can
 * ever succeed". This is visibility, not authorization; every backend still
 * checks the database role, subject gate and ownership on each call.
 *
 * A tool missing from TOOL_ROLES is visible to no role (fail closed).
 *
 * Pure module: no imports.
 */

export type McpRole = "admin" | "teacher" | "student";

const MCP_ROLES: readonly McpRole[] = ["admin", "teacher", "student"];

export const TOOL_ROLES: Readonly<Record<string, readonly McpRole[]>> = {
  // Read-only app tools: every role.
  list_html_app_subjects: ["admin", "teacher", "student"],
  list_html_apps: ["admin", "teacher", "student"],
  get_html_app: ["admin", "teacher", "student"],
  // App authoring and sharing: creators (teachers) and admins.
  create_html_app: ["admin", "teacher"],
  generate_html_app: ["admin", "teacher"],
  update_html_app: ["admin", "teacher"],
  delete_html_app: ["admin", "teacher"],
  get_html_app_sharing: ["admin", "teacher"],
  share_html_app: ["admin", "teacher"],
  // Assignments and learning materials: admins only.
  get_html_app_assignments: ["admin"],
  assign_html_app: ["admin"],
  upload_html_material: ["admin"],
  // Diagrams are saved by teachers only.
  upload_html_diagram: ["teacher"],
};

export function isMcpRole(value: unknown): value is McpRole {
  return typeof value === "string" && (MCP_ROLES as readonly string[]).includes(value);
}

/** Names of the tools the role can see. */
export function toolsForRole(role: McpRole): ReadonlySet<string> {
  return new Set(Object.keys(TOOL_ROLES).filter((name) => TOOL_ROLES[name].includes(role)));
}
