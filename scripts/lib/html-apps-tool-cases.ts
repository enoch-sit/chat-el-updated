/**
 * The subject-app tool cases shared by the stdio test
 * (scripts/test-mcp-html-apps-stdio.ts) and the HTTP test
 * (scripts/test-mcp-html-apps-http.ts): every app tool, the denial cases, and
 * the transport's filePath behaviour. The transport only says how to send one
 * tools/call or tools/list as a given fixture user.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { REMOTE_FILE_PATH_ERROR } from "../../lib/mcp/tools/html-upload";
import { FAKE_APP_IDS, FAKE_CLASSES, FAKE_SCHOOLS, type FakeCustomToolsApi, type FakeUserName } from "./fake-custom-tools-api";

export const EXPECTED_TOOL_NAMES = [
  "assign_html_app",
  "create_html_app",
  "delete_html_app",
  "generate_html_app",
  "get_html_app",
  "get_html_app_assignments",
  "get_html_app_sharing",
  "list_html_app_subjects",
  "list_html_apps",
  "share_html_app",
  "update_html_app",
  "upload_html_diagram",
  "upload_html_material",
];

export interface ToolReply {
  isError: boolean;
  text: string;
  structured: any;
}

export interface AppToolsTransport {
  /** true for stdio (filePath allowed), false for the remote endpoint. */
  local: boolean;
  call(user: FakeUserName, name: string, args: Record<string, unknown>): Promise<ToolReply>;
  listTools(user: FakeUserName): Promise<any[]>;
}

export type Check = (label: string, ok: boolean, detail?: unknown) => void;

export function createCheck(): { check: Check; failures(): number } {
  let failures = 0;
  return {
    check(label, ok, detail) {
      if (ok) {
        console.log(`  ok    ${label}`);
      } else {
        failures++;
        console.log(`  FAIL  ${label}${detail === undefined ? "" : `\n        ${JSON.stringify(detail)}`}`);
      }
    },
    failures: () => failures,
  };
}

/** A JSON-RPC tools/call reply as a ToolReply. */
export function toToolReply(reply: any): ToolReply {
  const result = reply?.result;
  return {
    isError: result?.isError === true,
    text: result?.content?.[0]?.text ?? JSON.stringify(reply),
    structured: result?.structuredContent,
  };
}

export async function runHtmlAppToolCases(t: AppToolsTransport, api: FakeCustomToolsApi, check: Check) {
  console.log("tools/list:");
  const tools = await t.listTools("teacher");
  const names = tools.map((x) => x.name);
  check("13 tools sorted by name", JSON.stringify(names) === JSON.stringify(EXPECTED_TOOL_NAMES), names);
  const create = tools.find((x) => x.name === "create_html_app");
  if (t.local) {
    check("create_html_app accepts filePath", "filePath" in (create?.inputSchema?.properties ?? {}), create?.inputSchema);
  } else {
    check(
      "no tool schema has filePath",
      tools.every((x) => !("filePath" in (x.inputSchema?.properties ?? {}))),
      tools.map((x) => [x.name, Object.keys(x.inputSchema?.properties ?? {})]),
    );
  }
  for (const x of tools.filter((d) => EXPECTED_TOOL_NAMES.includes(d.name) && !d.name.startsWith("upload_"))) {
    check(
      `${x.name}: title, annotations, inputSchema, outputSchema`,
      typeof x.title === "string" &&
        x.annotations?.openWorldHint === false &&
        x.inputSchema?.type === "object" &&
        x.outputSchema?.type === "object",
      x,
    );
  }

  console.log("teacher:");
  const subjects = await t.call("teacher", "list_html_app_subjects", {});
  const science = subjects.structured?.items?.find((s: any) => s.subject === "science");
  check("list_html_app_subjects: science canCreate", !subjects.isError && science?.canCreate === true, subjects);

  const html = "<!doctype html><html><body>uploaded</body></html>";
  if (t.local) {
    const file = path.join(os.tmpdir(), `mcp-html-apps-${process.pid}-${Date.now()}.html`);
    fs.writeFileSync(file, "<p>from file</p>");
    try {
      const fromFile = await t.call("teacher", "create_html_app", { subject: "science", title: "From file", filePath: file });
      check(
        "create_html_app from filePath",
        !fromFile.isError && fromFile.structured?.item?.html === "<p>from file</p>" && fromFile.structured.item.subject === "science",
        fromFile,
      );
    } finally {
      fs.rmSync(file, { force: true });
    }
  } else {
    const before = api.requests.length;
    const remoteFile = await t.call("teacher", "create_html_app", { subject: "science", title: "x", filePath: "C:/x.html" });
    check("create_html_app with filePath refused remotely", remoteFile.isError && remoteFile.text.includes(REMOTE_FILE_PATH_ERROR), remoteFile);
    check("refused filePath never reaches the API", api.requests.length === before, api.requests.length - before);
  }

  const created = await t.call("teacher", "create_html_app", { subject: "science", title: "  Uploaded  ", html, group: "Lab" });
  const appId: string = created.structured?.item?.id;
  check(
    "create_html_app from html",
    !created.isError && typeof appId === "string" && created.structured.item.title === "Uploaded" && created.structured.item.source === "own",
    created,
  );

  const listed = await t.call("teacher", "list_html_apps", { subject: "science" });
  const mine = listed.structured?.items?.find((a: any) => a.id === appId);
  check("list_html_apps science contains it, with permissions and source", !listed.isError && mine?.permissions?.canEdit === true && mine?.source === "own" && !("html" in mine), listed);

  const got = await t.call("teacher", "get_html_app", { id: appId });
  check("get_html_app returns its html", !got.isError && got.structured?.item?.html === html, got);

  const updated = await t.call("teacher", "update_html_app", { id: appId, title: "Renamed" });
  check("update_html_app title", !updated.isError && updated.structured?.item?.title === "Renamed", updated);

  const requestsBefore = api.requests.length;
  const nothing = await t.call("teacher", "update_html_app", { id: appId });
  check("update_html_app with no field -> error, no request", nothing.isError && /Nothing to update/.test(nothing.text) && api.requests.length === requestsBefore, nothing);
  const badShape = await t.call("teacher", "share_html_app", { id: appId, sharedWithStudents: "yes" });
  check("share_html_app with a non-boolean -> error, no request", badShape.isError && !/HTTP/.test(badShape.text) && api.requests.length === requestsBefore, badShape);

  const modelsBefore = api.modelCalls();
  const generated = await t.call("teacher", "generate_html_app", { subject: "science", prompt: "a counter", save: true });
  check(
    "generate_html_app save -> item (stream false sent)",
    !generated.isError && typeof generated.structured?.html === "string" && generated.structured?.item?.subject === "science",
    generated,
  );
  check("generate_html_app ran the model once", api.modelCalls() === modelsBefore + 1, api.modelCalls() - modelsBefore);

  const sharing = await t.call("teacher", "get_html_app_sharing", { id: appId });
  check(
    "get_html_app_sharing lists the teacher's class",
    !sharing.isError && sharing.structured?.classes?.some((c: any) => c.id === FAKE_CLASSES.C1) && sharing.structured.sharedWithStudents === false,
    sharing,
  );

  const shared = await t.call("teacher", "share_html_app", { id: appId, sharedWithStudents: true, classIds: [FAKE_CLASSES.C1] });
  check(
    "share_html_app with C1",
    !shared.isError && shared.structured?.sharedWithStudents === true && JSON.stringify(shared.structured.sharedClassIds) === JSON.stringify([FAKE_CLASSES.C1]),
    shared,
  );

  const teacherAssign = await t.call("teacher", "get_html_app_assignments", { id: appId });
  check("get_html_app_assignments as teacher -> HTTP 403, forbidden", teacherAssign.isError && teacherAssign.text.includes("HTTP 403, forbidden"), teacherAssign);

  console.log("admin:");
  const adminGet = await t.call("admin", "get_html_app_assignments", { id: appId });
  check("get_html_app_assignments as admin", !adminGet.isError && Array.isArray(adminGet.structured?.assignments) && Array.isArray(adminGet.structured?.warnings), adminGet);
  const assigned = await t.call("admin", "assign_html_app", {
    id: appId,
    assignments: [{ kind: "school", id: FAKE_SCHOOLS.A, roles: ["teacher", "student"] }],
  });
  check(
    "assign_html_app school A",
    !assigned.isError && assigned.structured?.assignments?.length === 1 && assigned.structured.assignments[0].kind === "school",
    assigned,
  );
  const badTarget = await t.call("admin", "assign_html_app", { id: appId, assignments: [{ kind: "school", id: "f".repeat(24) }] });
  check("assign_html_app unknown school -> validation with the target", badTarget.isError && badTarget.text.includes(`school:${"f".repeat(24)}`) && badTarget.text.includes("HTTP 400, validation"), badTarget);

  console.log("denials:");
  const outsider = await t.call("outsider", "get_html_app", { id: FAKE_APP_IDS.science });
  check("outsider get_html_app -> HTTP 404, not_found", outsider.isError && outsider.text.includes("HTTP 404, not_found"), outsider);

  const closedModels = api.modelCalls();
  const closedCreate = await t.call("closed", "create_html_app", { subject: "science", title: "t", html: "<p>x</p>" });
  check("closed-topic create_html_app -> HTTP 403, topic_closed", closedCreate.isError && closedCreate.text.includes("HTTP 403, topic_closed"), closedCreate);
  const closedGen = await t.call("closed", "generate_html_app", { subject: "science", prompt: "x" });
  check("closed-topic generate_html_app -> HTTP 403, topic_closed", closedGen.isError && closedGen.text.includes("HTTP 403, topic_closed"), closedGen);
  check("closed-topic generate never ran the model", api.modelCalls() === closedModels, api.modelCalls() - closedModels);

  console.log("cleanup:");
  const deleted = await t.call("teacher", "delete_html_app", { id: appId });
  check("delete_html_app", !deleted.isError && deleted.structured?.deleted === true && deleted.structured?.id === appId, deleted);
  const gone = await t.call("teacher", "get_html_app", { id: appId });
  check("deleted app -> HTTP 404, not_found", gone.isError && gone.text.includes("HTTP 404, not_found"), gone);
}
