// Example checks for the MCP share tools and the CLI share flags.
import assert from "node:assert/strict";
import { htmlAppsTools } from "@/lib/mcp/tools/html-apps";
import { buildShareCliArgs, ShareArgsError } from "../../lib/share-args";
import { check } from "../speech/harness";

const tools = htmlAppsTools({});
const def = (name: string) => tools.find((t) => t.definition.name === name)!.definition as unknown as {
  inputSchema: { required: string[]; properties: Record<string, unknown> };
  outputSchema: { required: string[]; properties: Record<string, unknown> };
};

check("MCP: output required lists unchanged; new optional fields; tool count unchanged", () => {
  assert.deepEqual(def("get_html_app_sharing").outputSchema.required, ["classes", "selectedClassIds", "sharedWithStudents", "sharedWithColleagues"]);
  assert.deepEqual(def("share_html_app").outputSchema.required, ["id", "sharedWithStudents", "sharedClassIds", "sharedWithColleagues"]);
  assert.deepEqual(def("share_html_app").inputSchema.required, ["id"]);
  for (const f of ["paused", "startsAt", "endsAt", "speechEnabled", "customLoggingEnabled"]) {
    assert.ok(f in def("share_html_app").inputSchema.properties, f);
  }
  for (const f of ["sharePaused", "shareStartsAt", "shareEndsAt", "speechEnabled", "customLoggingEnabled", "shareState", "policyRestricted", "sharePolicy"]) {
    assert.ok(f in def("get_html_app_sharing").outputSchema.properties, f);
  }
  assert.equal(tools.length, 11, "11 app tools");
  assert.ok(!tools.some((t) => /log/i.test(t.definition.name)), "no log tool");
  for (const name of ["create_html_app", "generate_html_app"]) {
    const d = tools.find((t) => t.definition.name === name)!.definition;
    assert.ok(d.description?.includes("window.ChatElLog"), name);
  }
});

check("CLI share flags", () => {
  const id = "a".repeat(24);
  assert.deepEqual(buildShareCliArgs(id, {}), { tool: "get_html_app_sharing", args: { id } });
  assert.deepEqual(buildShareCliArgs(id, { paused: "on" }), { tool: "share_html_app", args: { id, paused: true } });
  assert.deepEqual(buildShareCliArgs(id, { starts: "2027-01-15T08:00:00Z", ends: "none" }), {
    tool: "share_html_app",
    args: { id, startsAt: "2027-01-15T08:00:00Z", endsAt: null },
  });
  assert.deepEqual(buildShareCliArgs(id, { speech: "off", logging: "on" }), {
    tool: "share_html_app",
    args: { id, speechEnabled: false, customLoggingEnabled: true },
  });
  const both = buildShareCliArgs(id, { students: "on", classes: "c1,c2", colleagues: "off", paused: "off" });
  assert.deepEqual(both, {
    tool: "share_html_app",
    args: { id, sharedWithStudents: true, classIds: ["c1", "c2"], sharedWithColleagues: false, paused: false },
  });
  assert.ok(!("sharedWithStudents" in buildShareCliArgs(id, { logging: "off" }).args), "new flags alone omit sharedWithStudents");
  assert.throws(() => buildShareCliArgs(id, { classes: "c1" }), ShareArgsError, "kept: --classes needs --students");
  assert.throws(() => buildShareCliArgs(id, { colleagues: "on" }), ShareArgsError);
  assert.throws(() => buildShareCliArgs(id, { paused: "maybe" }), ShareArgsError);
});
