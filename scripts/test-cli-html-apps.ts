/**
 * Subject-app commands of the CLI (scripts/upload-html.ts). No test framework,
 * no database, no AI: each case spawns the CLI with CHAT_EL_SESSION set to a
 * fixture user's id, and its HTTP calls go to the in-memory fake of
 * /api/custom-tools (scripts/lib/fake-custom-tools-api.ts) on 127.0.0.1.
 *
 * Run from the project root:
 *   node node_modules/tsx/dist/cli.mjs scripts/test-cli-html-apps.ts
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  FAKE_APP_IDS,
  FAKE_CLASSES,
  FAKE_GENERATED_HTML,
  FAKE_SCHOOLS,
  FAKE_USERS,
  createFakeCustomToolsApi,
  startFakeCustomToolsServer,
  type FakeUserName,
} from "./lib/fake-custom-tools-api";

interface CliRun {
  code: number | null;
  stdout: string;
  stderr: string;
  json: any;
}

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    console.log(`  ok    ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}`);
    if (detail !== undefined) console.log(`        ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
  }
}

const tsx = path.resolve("node_modules/tsx/dist/cli.mjs");

function runCli(baseUrl: string, args: string[], opts: { user: FakeUserName; stdin?: string }): Promise<CliRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsx, "scripts/upload-html.ts", ...args], {
      env: {
        ...process.env,
        CHAT_EL_BASE_URL: baseUrl,
        CHAT_EL_SESSION: FAKE_USERS[opts.user].id,
        CHAT_EL_ALLOW_REMOTE: "",
        NEXT_PUBLIC_BASE_PATH: "",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`timeout: ${args.join(" ")} (stderr: ${stderr})`));
    }, 60_000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      let json: any = null;
      try {
        json = JSON.parse(stdout);
      } catch {
        json = null;
      }
      resolve({ code, stdout, stderr, json });
    });
    child.stdin.end(opts.stdin ?? "");
  });
}

async function main() {
  const api = createFakeCustomToolsApi();
  const server = await startFakeCustomToolsServer(api);
  const base = server.url;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-html-apps-"));
  const tmpFile = path.join(tmpDir, "circuits.html");
  const fileHtml = "<!doctype html><html><body>circuits</body></html>";
  fs.writeFileSync(tmpFile, fileHtml);
  const cli = (args: string[], user: FakeUserName = "teacher", stdin?: string) => runCli(base, args, { user, stdin });

  try {
    // ------------------------------------------------------------ help
    console.log("help");
    const help = await cli(["--help"]);
    const commands = ["upload", "subjects", "list", "get", "create", "generate", "update", "delete", "share", "assign", "help"];
    check("--help exits 0", help.code === 0, help.stderr);
    check(
      "--help lists every command",
      commands.every((c) => new RegExp(`^  ${c}\\s`, "m").test(help.stdout)),
      help.stdout.slice(0, 400),
    );

    // ------------------------------------------------------------ dry runs
    console.log("dry runs");
    const id = FAKE_APP_IDS.science;
    const dryCases: [string, string[], string, string][] = [
      ["subjects", ["subjects"], "GET", "/api/custom-tools/subjects"],
      ["list", ["list", "--subject", "science"], "GET", "/api/custom-tools?subject=science"],
      ["get", ["get", "--id", id], "GET", `/api/custom-tools/${id}`],
      ["create", ["create", "--subject", "science", "--title", "t", "--file", tmpFile], "POST", "/api/custom-tools"],
      ["generate", ["generate", "--subject", "science", "--prompt", "x", "--save"], "POST", "/api/custom-tools/generate"],
      ["update", ["update", "--id", id, "--title", "t2"], "PATCH", `/api/custom-tools/${id}`],
      ["delete", ["delete", "--id", id], "DELETE", `/api/custom-tools/${id}`],
      ["share (show)", ["share", "--id", id], "GET", `/api/custom-tools/${id}/share`],
      ["share (change)", ["share", "--id", id, "--students", "off"], "PATCH", `/api/custom-tools/${id}/share`],
      ["assign (show)", ["assign", "--id", id], "GET", `/api/custom-tools/${id}/assignments`],
      ["assign (replace)", ["assign", "--id", id, "--targets", "none"], "PUT", `/api/custom-tools/${id}/assignments`],
    ];
    const before = api.requests.length;
    for (const [name, args, method, route] of dryCases) {
      const r = await cli([...args, "--dry-run", "--json"]);
      check(
        `${name} --dry-run: ${method} ${route}`,
        r.code === 0 &&
          r.json?.ok === true &&
          r.json?.dryRun === true &&
          r.json?.request?.method === method &&
          r.json?.request?.url === base + route,
        r.json ?? r.stderr,
      );
      if (name === "create") {
        check("create --dry-run shows the HTML as a size", r.json?.request?.body?.html === `<${fileHtml.length} bytes of HTML>`, r.json);
      }
      if (name === "generate") {
        check("generate --dry-run asks for JSON (stream false)", r.json?.request?.body?.stream === false, r.json);
      }
    }
    check("dry runs sent nothing", api.requests.length === before, api.requests.slice(before));

    // ------------------------------------------------------------ live, as teacher
    console.log("live (teacher)");
    const subjects = await cli(["subjects", "--json"]);
    const science = (subjects.json?.result?.items ?? []).find((s: any) => s.subject === "science");
    check("subjects: science canCreate", subjects.code === 0 && science?.canCreate === true, subjects.json ?? subjects.stderr);

    const created = await cli(["create", "--subject", "science", "--title", "Circuits", "--file", tmpFile, "--json"]);
    const createdId: string = created.json?.result?.item?.id;
    check(
      "create from a file",
      created.code === 0 && !!createdId && created.json?.result?.item?.subject === "science" &&
        created.json?.result?.item?.html === fileHtml,
      created.json ?? created.stderr,
    );

    const stdinHtml = "<!doctype html><html><body>from stdin</body></html>";
    const piped = await cli(["create", "--subject", "science", "--title", "Piped", "--file", "-", "--json"], "teacher", stdinHtml);
    check("create from stdin", piped.code === 0 && piped.json?.result?.item?.html === stdinHtml, piped.json ?? piped.stderr);

    const listed = await cli(["list", "--subject", "science", "--json"]);
    const ids = (listed.json?.result?.items ?? []).map((i: any) => i.id);
    check("list --subject science contains the new app", listed.code === 0 && ids.includes(createdId), listed.json ?? listed.stderr);

    const got = await cli(["get", "--id", createdId, "--json"]);
    check("get returns the HTML", got.code === 0 && got.json?.result?.item?.html === fileHtml, got.json ?? got.stderr);

    const human = await cli(["get", "--id", createdId]);
    check(
      "get (human) shows the HTML as a size",
      human.code === 0 && human.stdout.includes(`html        : <${fileHtml.length} bytes>`) && !human.stdout.includes("circuits</body>"),
      human.stdout,
    );

    const updated = await cli(["update", "--id", createdId, "--title", "Renamed", "--json"]);
    check("update --title", updated.code === 0 && updated.json?.result?.item?.title === "Renamed", updated.json ?? updated.stderr);

    const generated = await cli(["generate", "--subject", "science", "--prompt", "x", "--save", "--json"]);
    check(
      "generate --save returns the saved item",
      generated.code === 0 && generated.json?.result?.html === FAKE_GENERATED_HTML && !!generated.json?.result?.item?.id,
      generated.json ?? generated.stderr,
    );

    const sharing = await cli(["share", "--id", createdId, "--json"]);
    check(
      "share --id shows the sharing",
      sharing.code === 0 && Array.isArray(sharing.json?.result?.classes) && sharing.json?.result?.sharedWithStudents === false,
      sharing.json ?? sharing.stderr,
    );

    const shared = await cli(["share", "--id", createdId, "--students", "on", "--classes", FAKE_CLASSES.C1, "--json"]);
    check(
      "share --students on --classes C1",
      shared.code === 0 &&
        shared.json?.result?.sharedWithStudents === true &&
        JSON.stringify(shared.json?.result?.sharedClassIds) === JSON.stringify([FAKE_CLASSES.C1]),
      shared.json ?? shared.stderr,
    );

    const noYes = await cli(["delete", "--id", createdId, "--json"]);
    check("delete without --yes exits 1", noYes.code === 1 && noYes.json?.ok === false, noYes.json ?? noYes.stderr);

    const deleted = await cli(["delete", "--id", createdId, "--yes", "--json"]);
    check("delete --yes", deleted.code === 0 && deleted.json?.result?.deleted === true, deleted.json ?? deleted.stderr);

    // ------------------------------------------------------------ live, as admin
    console.log("live (admin)");
    const shown = await cli(["assign", "--id", FAKE_APP_IDS.science, "--json"], "admin");
    check("assign --id shows the assignments", shown.code === 0 && Array.isArray(shown.json?.result?.assignments), shown.json ?? shown.stderr);

    const assigned = await cli(
      ["assign", "--id", FAKE_APP_IDS.science, "--targets", `school:${FAKE_SCHOOLS.A}:teacher+student`, "--json"],
      "admin",
    );
    const first = assigned.json?.result?.assignments?.[0];
    check(
      "assign --targets school:A:teacher+student",
      assigned.code === 0 && first?.kind === "school" && first?.id === FAKE_SCHOOLS.A &&
        JSON.stringify(first?.roles) === JSON.stringify(["teacher", "student"]),
      assigned.json ?? assigned.stderr,
    );

    const badTargets = await cli(["assign", "--id", FAKE_APP_IDS.science, "--targets", "group:x", "--json"], "admin");
    check("assign with a bad kind exits 1", badTargets.code === 1 && badTargets.json?.ok === false, badTargets.json);

    // ------------------------------------------------------------ denials
    console.log("denials");
    const outsider = await cli(["get", "--id", FAKE_APP_IDS.science, "--json"], "outsider");
    check(
      "outsider get -> 404 not_found",
      outsider.code === 1 && outsider.json?.ok === false && outsider.json?.status === 404 && outsider.json?.code === "not_found",
      outsider.json ?? outsider.stderr,
    );
    const outsiderHuman = await cli(["get", "--id", FAKE_APP_IDS.science], "outsider");
    check("outsider get (human) -> ERROR line with status and code", outsiderHuman.code === 1 && outsiderHuman.stderr.includes("(HTTP 404, not_found)"), outsiderHuman.stderr);

    const closed = await cli(["create", "--subject", "science", "--title", "x", "--file", tmpFile, "--json"], "closed");
    check(
      "closed create in science -> 403 topic_closed",
      closed.code === 1 && closed.json?.ok === false && closed.json?.status === 403 && closed.json?.code === "topic_closed",
      closed.json ?? closed.stderr,
    );

    // ------------------------------------------------------------ upload unchanged
    console.log("upload");
    const upload = await cli(["upload", "--target", "diagram", "--file", tmpFile, "--title", "t", "--dry-run", "--json"]);
    check(
      "upload --dry-run keeps its shape",
      upload.code === 0 &&
        upload.json?.ok === true &&
        upload.json?.dryRun === true &&
        upload.json?.target === "diagram" &&
        upload.json?.request?.method === "POST" &&
        upload.json?.request?.url === `${base}/api/html-content`,
      upload.json ?? upload.stderr,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await server.close();
  }

  if (failures > 0) {
    console.log(`FAIL (${failures})`);
    process.exit(1);
  }
  console.log("PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
