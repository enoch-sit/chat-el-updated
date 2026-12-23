/**
 * Upload HTML pages and manage subject HTML apps (老師自訂工具) from the
 * command line, through the same API routes and access checks as the web UI.
 * See scripts/lib/html-upload.ts for how auth and the server URL are resolved.
 * Run with --help for the full usage text.
 *
 * Commands:
 *   upload    an HTML page as a 圖解 or a learning material (the default)
 *   subjects, list, get, create, generate, update, delete, share, assign
 *             subject HTML apps. Each is a thin flag-to-argument mapper over
 *             the MCP tool handlers in lib/mcp/tools/html-apps.ts (the same
 *             validation and route table as the MCP servers), sent with the
 *             user's session cookie (scripts/lib/html-apps.ts). The server
 *             decides access for the signed-in account; this file has no
 *             role, school or subject rules.
 *
 * Token mode: with CHAT_EL_MCP_TOKEN set, every command (including upload) is
 * one tools/call to /api/mcp with the bearer token (scripts/lib/mcp-remote.ts);
 * --file is read locally and sent as html. The token is never printed; dry
 * runs show its 12-character prefix.
 *
 * Usage (from the project root, with `npm run dev` running):
 *
 *   npm run upload:html -- upload --target diagram --file ./page.html --title "分數加法"
 *   npm run upload:html -- subjects
 *   npm run upload:html -- create --subject science --title "Circuits" --file ./circuits.html
 *   npm run upload:html -- generate --subject english --prompt "A vocabulary quiz" --save --json
  npm run upload:html -- generate --subject english --save --json \\
    --prompt "An English read-aloud app with 5 sentences that plays each one and scores my pronunciation"
 *
 * The `upload` subcommand is the default, so the older form without it
 * (`npm run upload:html -- --target diagram --file ...`) still works.
 */
import { forwardingTools } from "../lib/mcp/forward";
import { ToolError } from "../lib/mcp/protocol";
import { htmlAppsTools, appsBackend } from "../lib/mcp/tools/html-apps";
import { SUBJECTS } from "../lib/subjects";
import { dryRunApiCaller, fetchApiCaller } from "./lib/html-apps";
import { buildShareCliArgs, ShareArgsError } from "./lib/share-args";
import { LOG_CLI_NOTE } from "../lib/app-logs/prompt";
import { loadEnv } from "./lib/load-env";
import { dryRunToolCall, mcpEndpoint, remoteMcpClient, tokenAuthSummary } from "./lib/mcp-remote";
import {
  MATERIAL_AUDIENCES,
  configFromEnv,
  loadHtml,
  uploadDiagram,
  uploadMaterial,
  type ClientConfig,
  type HtmlSource,
} from "./lib/html-upload";

const SUBJECT_KEYS = SUBJECTS.map((s) => s.value).join(" | ");

const HELP = `Usage: npm run upload:html -- [command] [options]

Commands:
  upload    Upload an HTML page as a 圖解 or learning material (default)
  subjects  List subjects and whether you can view / create apps in each
  list      List the HTML apps you can see in a subject
  get       Show one app (its HTML is shown as a size)
  create    Create an app in a subject from your own HTML file
  generate  Generate an app with AI (optionally save it)
  update    Change an app's title, fields or HTML
  delete    Delete an app (needs --yes)
  share     Show or change who an app is shared with
  assign    Show or replace an app's assignments (admins)
  help      Show this help

Subject keys: ${SUBJECT_KEYS} (list also accepts all)

Access is decided by the server for the signed-in account: admins can use
every app and assign apps to users, classes or schools; the creator of an app
can edit, delete and share it with their own classes and colleagues; teachers
can create apps in a subject only when its 老師自訂工具 topic is open for them.
List and get results show your permissions and why you can see the app.

Commands by role (the account's role decides which tools the server offers):
  student  subjects, list, get
  teacher  also create, generate, update, delete, share and
           upload --target diagram
  admin    everything except upload --target diagram (also assign and
           upload --target material)
A command your role cannot use fails with "Tool not available for your
account" (token mode) or HTTP 403 (cookie mode).

Speech in apps:
  Apps made with create or generate can call window.ChatElSpeech when they run
  in the chat-el workspace: isAvailable(), speak(), stop(), recognize() and
  assess(). That gives text-to-speech and speech recognition in en-US, zh-HK
  and zh-CN, and English (en-US) pronunciation scores. Do not add a script tag
  for it; the workspace injects it, and the Azure key stays on the server.
  Call isAvailable() first and hide speech buttons when it returns false.

Logging in apps:
${LOG_CLI_NOTE}

Deploying an app to pupils:
  share is how an app is deployed to pupils. Save the app (create, or
  generate --save), run share --id <id> to see your classes, then
  share --id <id> --students on --classes <classId>. Pupils in those classes
  open it under 老師自訂工具, and its speech features work for them too.

upload options:
  --target <diagram|material>  (required) where to save the page
                               diagram  : a 圖解 via /api/html-content (teacher;
                                          needs math:ai-diagram open)
                               material : the learning-material pool via
                                          /api/admin/learning-materials (admin)
  --file <path|->              (required) .html/.htm file, or - to read stdin
  --title <text>               (required)
  --filename <name>            file name to store (default: the file's name,
                               or page.html for stdin)
  --toolKey <key>              (diagram) replace your existing 圖解 with this key
  --subject <key>              (material, required) english | math | ...
  --audience <who>             (material) ${MATERIAL_AUDIENCES.join(" | ")} (default both)
  --description <text>         (material)

subjects:   no options
list:       [--subject <key|all>]           default math
get:        --id <id>
create:     --subject <key> --title <text> --file <path|->
            [--sub <text>] [--group <text>] [--icon <name>] [--iconBg <class>]
generate:   --prompt <text> [--subject <key>] [--id <id>] [--save]
            [--title <text>] [--locale <zh-Hant|en>] [--file <path|->]
            --id revises that app; --file gives the HTML to revise;
            --save stores the result (a new app, or the --id app)
update:     --id <id> [--title <text>] [--sub <text>] [--group <text>]
            [--icon <name>] [--iconBg <class>] [--file <path|->]
delete:     --id <id> --yes
share:      --id <id>                        show the current sharing
            --id <id> --students <on|off> [--classes <id,id>]
                      [--colleagues <on|off>]  change it (--classes is
                                               required with --students on)
            --id <id> [--paused <on|off>] [--starts <iso|none>]
                      [--ends <iso|none>] [--speech <on|off>]
                      [--logging <on|off>]     pause, time window (ISO 8601
                                               with Z or an offset; none
                                               clears), speech and logging
                                               for pupils and colleagues;
                                               these work without --students
assign:     --id <id>                        show the assignments
            --id <id> --targets <list>       replace them; <list> is none, or
                                             comma-separated kind:id[:roles]
                                             kind user | class | school,
                                             roles teacher+student (default both)

General options:
  --dry-run   validate and print the request without sending it
  --json      print the result (or error) as one JSON object on stdout
  -h, --help  show this help

Environment (real env, or .env.development.local / .env.local / .env):
  CHAT_EL_BASE_URL        default http://localhost:3000
  CHAT_EL_MCP_TOKEN       personal access token from /account/access-tokens;
                          when set, every command goes to /api/mcp (takes
                          precedence over CHAT_EL_SESSION and username/password)
  CHAT_EL_SESSION         session cookie value, or
  CHAT_EL_USERNAME / CHAT_EL_PASSWORD   a local account
  CHAT_EL_ALLOW_REMOTE=1  allow a non-localhost https server

Examples:
  npm run upload:html -- --target diagram --file ./page.html --title "分數加法"
  cat page.html | npm run upload:html -- upload --target diagram --file - --title "分數加法"
  npm run upload:html -- upload --target material --file ./page.html --title Reading \\
    --subject english --audience both --dry-run --json
  npm run upload:html -- subjects
  npm run upload:html -- list --subject science
  npm run upload:html -- create --subject science --title "Circuits" --file ./circuits.html
  npm run upload:html -- generate --subject english --prompt "A vocabulary quiz" --save --json
  npm run upload:html -- generate --subject english --save --json \\
    --prompt "An English read-aloud app with 5 sentences that plays each one and scores my pronunciation"
  npm run upload:html -- share --id <id> --students on --classes <classId> --colleagues on
  npm run upload:html -- assign --id <id> --targets school:<schoolId>:teacher+student
  npm run upload:html -- delete --id <id> --yes
`;

const VALUE_FLAGS = [
  "target",
  "file",
  "title",
  "filename",
  "toolKey",
  "subject",
  "audience",
  "description",
  "id",
  "prompt",
  "locale",
  "sub",
  "group",
  "icon",
  "iconBg",
  "students",
  "classes",
  "colleagues",
  "paused",
  "starts",
  "ends",
  "speech",
  "logging",
  "targets",
];
const BOOLEAN_FLAGS = ["dry-run", "json", "help", "save", "yes"];
const APP_COMMANDS = ["subjects", "list", "get", "create", "generate", "update", "delete", "share", "assign"];

class UsageError extends Error {}

interface Parsed {
  command: string;
  values: Record<string, string>;
  flags: Set<string>;
}

function parseArgs(argv: string[]): Parsed {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h") {
      flags.add("help");
      continue;
    }
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const key = eq === -1 ? token.slice(2) : token.slice(2, eq);
    if (BOOLEAN_FLAGS.includes(key)) {
      if (eq !== -1) throw new UsageError(`--${key} does not take a value.`);
      flags.add(key);
    } else if (VALUE_FLAGS.includes(key)) {
      let value: string | undefined;
      if (eq !== -1) {
        value = token.slice(eq + 1);
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          value = next;
          i++;
        }
      }
      if (value === undefined) throw new UsageError(`--${key} needs a value.`);
      values[key] = value;
    } else {
      throw new UsageError(`Unknown option --${key}. Run with --help for usage.`);
    }
  }
  if (positionals.length > 1) {
    throw new UsageError(`Unexpected argument: ${positionals[1]}. Run with --help for usage.`);
  }
  return { command: positionals[0] ?? "upload", values, flags };
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new UsageError("--file - reads HTML from stdin, but nothing is piped in.");
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

function authSummary(config: ClientConfig): string | null {
  if (config.token) return tokenAuthSummary(config);
  if (config.session) return "session cookie from CHAT_EL_SESSION";
  if (config.username && config.password) return "sign in via /api/auth/login with CHAT_EL_USERNAME/CHAT_EL_PASSWORD";
  return null;
}

/** Run the upload command; returns the object printed by --json. */
async function upload(values: Record<string, string>, dryRun: boolean, log: (line: string) => void) {
  const v = (key: string) => (values[key] ?? "").trim();
  const target = v("target");
  const file = v("file");
  const title = v("title");
  if (target !== "diagram" && target !== "material") throw new UsageError("--target must be diagram or material.");
  if (!file) throw new UsageError("--file is required (a path, or - for stdin).");
  if (!title) throw new UsageError("--title is required.");
  const subject = v("subject");
  const audience = v("audience") || "both";
  const description = v("description");
  if (target === "material") {
    if (!subject) throw new UsageError("--subject is required for --target material.");
    if (!(MATERIAL_AUDIENCES as readonly string[]).includes(audience)) {
      throw new UsageError(`--audience must be one of: ${MATERIAL_AUDIENCES.join(", ")}.`);
    }
  }

  const filename = v("filename") || undefined;
  const source: HtmlSource = file === "-" ? { html: await readStdin(), filename } : { filePath: file, filename };
  const config = configFromEnv();
  log(`Server: ${config.baseUrl}`);

  if (config.token) {
    // Token mode: one tools/call to /api/mcp; the page is read here and sent as html.
    const loaded = loadHtml(source);
    const toolKey = v("toolKey");
    const tool = target === "diagram" ? "upload_html_diagram" : "upload_html_material";
    const args: Record<string, unknown> =
      target === "diagram"
        ? { title, html: loaded.html, ...(toolKey ? { toolKey } : {}) }
        : { title, subject, audience, description, filename: loaded.filename, html: loaded.html };
    if (dryRun) {
      const request = asObj((await dryRunToolCall(config)(tool, args)).request);
      log("Dry run: nothing was sent.");
      log(`  POST ${mcpEndpoint(config)} tools/call ${tool}`);
      for (const [key, value] of Object.entries(asObj(request.body))) log(`  ${key.padEnd(11)}: ${String(value)}`);
      log(`  auth       : ${String(request.auth)}`);
      return { ok: true, dryRun: true, target, request, warnings: [] };
    }
    const result = await remoteMcpClient(config).callTool(tool, args);
    logUpload(target, result, log);
    return { ok: true, target, result };
  }

  if (dryRun) {
    // Same checks the upload functions run before any request.
    const loaded = loadHtml(source);
    const auth = authSummary(config);
    const htmlInfo = `<${loaded.bytes.length} bytes of HTML>`;
    const request =
      target === "diagram"
        ? {
            method: "POST",
            url: `${config.baseUrl}/api/html-content`,
            contentType: "application/json",
            body: { title, html: htmlInfo, ...(v("toolKey") ? { toolKey: v("toolKey") } : {}) },
          }
        : {
            method: "POST",
            url: `${config.baseUrl}/api/admin/learning-materials`,
            contentType: "multipart/form-data",
            body: { file: `${loaded.filename} ${htmlInfo}`, subject, title, description, audience },
          };
    const warnings = auth ? [] : ["No credentials: set CHAT_EL_SESSION, or CHAT_EL_USERNAME and CHAT_EL_PASSWORD."];
    log("Dry run: nothing was sent.");
    log(`  ${request.method} ${request.url} (${request.contentType})`);
    for (const [key, value] of Object.entries(request.body)) log(`  ${key.padEnd(11)}: ${value}`);
    log(`  auth       : ${auth ?? "none"}`);
    for (const warning of warnings) log(`WARNING: ${warning}`);
    return { ok: true, dryRun: true, target, request: { ...request, auth }, warnings };
  }

  if (target === "diagram") {
    const result = await uploadDiagram(config, { title, source, toolKey: v("toolKey") || undefined });
    logUpload(target, { ...result }, log);
    return { ok: true, target, result };
  }

  const result = await uploadMaterial(config, {
    title,
    subject,
    source,
    audience,
    description: description || undefined,
  });
  logUpload(target, result, log);
  return { ok: true, target, result };
}

function logUpload(target: "diagram" | "material", result: Record<string, unknown>, log: (line: string) => void) {
  if (target === "diagram") {
    log("Saved 圖解.");
    log(`  toolKey : ${String(result.toolKey)}`);
    log(`  title   : ${String(result.title)}`);
    log(`  shared  : ${result.sharedWithStudents ? "yes" : "no"}`);
    return;
  }
  log("Added learning material.");
  for (const key of ["id", "_id", "title", "subject", "audience", "filename", "size"]) {
    if (result[key] !== undefined) log(`  ${key.padEnd(9)}: ${String(result[key])}`);
  }
}

// ---------------------------------------------------------------- subject-app commands

// Only .html/.htm files are read (loadHtml).
const readLocalFile = (filePath: string) => {
  const loaded = loadHtml({ filePath });
  return { bytes: loaded.bytes, filename: loaded.filename };
};

/** The MCP tool handlers, with local files read the same way as the stdio server. */
const appTools = new Map(htmlAppsTools({ readLocalFile }).map((t) => [t.definition.name, t]));

type Values = Record<string, string>;

function needValue(values: Values, key: string, command: string): string {
  const value = (values[key] ?? "").trim();
  if (!value) throw new UsageError(`${command} needs --${key}.`);
  return value;
}

/** Copy the flags that were given, as tool arguments of the same name. */
function pick(values: Values, keys: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) if (values[key] !== undefined) out[key] = values[key];
  return out;
}


function splitList(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** --targets: none, or comma-separated kind:id[:role+role]. */
function parseTargets(raw: string): Record<string, unknown>[] {
  if (raw.trim().toLowerCase() === "none") return [];
  const entries = splitList(raw);
  if (entries.length === 0) throw new UsageError("--targets needs none or kind:id[:roles] entries.");
  return entries.map((entry) => {
    const parts = entry.split(":").map((p) => p.trim());
    const [kind, id, roles] = parts;
    if (parts.length < 2 || parts.length > 3 || !id) {
      throw new UsageError(`Bad --targets entry "${entry}": use kind:id or kind:id:teacher+student.`);
    }
    if (kind !== "user" && kind !== "class" && kind !== "school") {
      throw new UsageError(`Bad --targets entry "${entry}": kind must be user, class or school.`);
    }
    if (roles === undefined) return { kind, id };
    const list = roles.split("+").map((r) => r.trim());
    if (list.length === 0 || !list.every((r) => r === "teacher" || r === "student")) {
      throw new UsageError(`Bad --targets entry "${entry}": roles must be teacher, student or teacher+student.`);
    }
    return { kind, id, roles: list };
  });
}

/** The page from --file: a path for the tool to read, or stdin as html. */
async function fileSource(values: Values): Promise<{ filePath: string } | { html: string } | {}> {
  const file = (values.file ?? "").trim();
  if (!file) return {};
  return file === "-" ? { html: await readStdin() } : { filePath: file };
}

/** Map a command and its flags to one tool and its arguments. */
async function appToolCall(
  command: string,
  values: Values,
  flags: Set<string>,
): Promise<{ tool: string; args: Record<string, unknown> }> {
  const fields = ["sub", "group", "icon", "iconBg"] as const;
  switch (command) {
    case "subjects":
      return { tool: "list_html_app_subjects", args: {} };
    case "list":
      return { tool: "list_html_apps", args: pick(values, ["subject"]) };
    case "get":
      return { tool: "get_html_app", args: { id: needValue(values, "id", command) } };
    case "create": {
      const subject = needValue(values, "subject", command);
      const title = needValue(values, "title", command);
      needValue(values, "file", command);
      return {
        tool: "create_html_app",
        args: { subject, title, ...pick(values, fields), ...(await fileSource(values)) },
      };
    }
    case "generate": {
      const prompt = needValue(values, "prompt", command);
      const args: Record<string, unknown> = { prompt, ...pick(values, ["subject", "title", "locale"]) };
      if (values.id !== undefined) args.toolId = values.id;
      if (flags.has("save")) args.save = true;
      const file = (values.file ?? "").trim();
      if (file) args.currentHtml = file === "-" ? await readStdin() : loadHtml({ filePath: file }).html;
      return { tool: "generate_html_app", args };
    }
    case "update":
      return {
        tool: "update_html_app",
        args: {
          id: needValue(values, "id", command),
          ...pick(values, ["title", ...fields]),
          ...(await fileSource(values)),
        },
      };
    case "delete": {
      const id = needValue(values, "id", command);
      if (!flags.has("yes") && !flags.has("dry-run")) throw new UsageError("delete needs --yes.");
      return { tool: "delete_html_app", args: { id } };
    }
    case "share": {
      const id = needValue(values, "id", command);
      try {
        return buildShareCliArgs(id, values);
      } catch (error) {
        if (error instanceof ShareArgsError) throw new UsageError(error.message);
        throw error;
      }
    }
    case "assign": {
      const id = needValue(values, "id", command);
      if (values.targets === undefined) return { tool: "get_html_app_assignments", args: { id } };
      return { tool: "assign_html_app", args: { id, assignments: parseTargets(values.targets) } };
    }
    default:
      throw new UsageError(`Unknown command: ${command}. Run with --help for usage.`);
  }
}

// ---------------------------------------------------------------- human output

type Obj = Record<string, unknown>;
const asObj = (value: unknown): Obj => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {});
const asList = (value: unknown): Obj[] => (Array.isArray(value) ? value.map(asObj) : []);
const yesNo = (value: unknown) => (value ? "yes" : "no");

function actionsOf(permissions: unknown): string {
  const p = asObj(permissions);
  const names: [string, string][] = [
    ["canRead", "read"],
    ["canEdit", "edit"],
    ["canDelete", "delete"],
    ["canShare", "share"],
    ["canAssign", "assign"],
  ];
  const allowed = names.filter(([key]) => p[key]).map(([, label]) => label);
  return allowed.length ? allowed.join(", ") : "none";
}

function logItem(item: unknown, log: (line: string) => void) {
  const it = asObj(item);
  log(`  id          : ${String(it.id ?? "")}`);
  log(`  subject     : ${String(it.subject ?? "")}`);
  log(`  title       : ${String(it.title ?? "")}`);
  log(`  owner       : ${String(it.ownerName ?? "")} (${String(it.ownerId ?? "")})`);
  log(`  source      : ${String(it.source ?? "")}`);
  log(`  permissions : ${actionsOf(it.permissions)}`);
  if (typeof it.html === "string") log(`  html        : <${Buffer.byteLength(it.html)} bytes>`);
}

function logResult(command: string, tool: string, result: Obj, log: (line: string) => void) {
  switch (tool) {
    case "list_html_app_subjects":
      for (const s of asList(result.items)) {
        log(`  ${String(s.subject).padEnd(11)} ${String(s.label ?? "")}  view: ${yesNo(s.canView)}  create: ${yesNo(s.canCreate)}`);
      }
      return;
    case "list_html_apps": {
      const items = asList(result.items);
      log(`${items.length} app(s)`);
      for (const it of items) {
        log(`  ${String(it.id)}  ${String(it.subject)}  ${String(it.title)}  (${String(it.source)}; ${actionsOf(it.permissions)})`);
      }
      return;
    }
    case "get_html_app":
    case "create_html_app":
    case "update_html_app":
      if (command === "create") log("Created app.");
      if (command === "update") log("Updated app.");
      logItem(result.item, log);
      return;
    case "generate_html_app":
      log(`Generated: ${String(result.title ?? "")}`);
      if (typeof result.html === "string") log(`  html        : <${Buffer.byteLength(result.html)} bytes>`);
      if (result.item) {
        log("Saved app.");
        logItem(result.item, log);
      } else {
        log("Not saved (use --save, or --json to get the HTML).");
      }
      return;
    case "delete_html_app":
      log(`Deleted ${String(result.id ?? "")}`);
      return;
    case "get_html_app_sharing":
    case "share_html_app":
      if (tool === "share_html_app") log("Sharing updated.");
      for (const [key, value] of Object.entries(result)) {
        if (key === "classes") {
          log(`  classes     :`);
          for (const c of asList(value)) log(`    ${String(c.id)}  ${String(c.name ?? "")}`);
        } else {
          const text = Array.isArray(value)
            ? value.join(", ") || "(none)"
            : value && typeof value === "object"
              ? JSON.stringify(value)
              : String(value);
          log(`  ${key.padEnd(20)}: ${text}`);
        }
      }
      return;
    case "get_html_app_assignments":
    case "assign_html_app": {
      if (tool === "assign_html_app") log("Assignments replaced.");
      const list = asList(result.assignments);
      log(`${list.length} assignment(s)`);
      for (const a of list) {
        const roles = Array.isArray(a.roles) && a.roles.length ? a.roles.join("+") : "teacher+student";
        log(`  ${String(a.kind)}:${String(a.id)}  ${roles}  ${String(a.label ?? "")}${a.missing ? "  (missing)" : ""}`);
      }
      for (const w of Array.isArray(result.warnings) ? result.warnings : []) log(`WARNING: ${String(w)}`);
      return;
    }
  }
}

/** Run one subject-app command; returns the object printed by --json. */
async function appCommand(command: string, values: Values, flags: Set<string>, log: (line: string) => void) {
  const dryRun = flags.has("dry-run");
  const { tool, args } = await appToolCall(command, values, flags);
  const local = appTools.get(tool)!;
  const config = configFromEnv();
  log(`Server: ${config.baseUrl}`);
  let result: Obj;
  if (config.token) {
    // Token mode: the same tool, called on /api/mcp (filePath read here, sent as html).
    const callTool = dryRun ? dryRunToolCall(config) : remoteMcpClient(config).callTool;
    const [handler] = forwardingTools([local], callTool, readLocalFile);
    const unused = appsBackend(async () => {
      throw new Error("token mode forwards every call to /api/mcp");
    });
    result = (await handler.call(args, { htmlApps: unused })) as Obj;
  } else {
    const htmlApps = appsBackend(dryRun ? dryRunApiCaller(config) : fetchApiCaller(config));
    result = (await local.call(args, { htmlApps })) as Obj;
  }

  if (dryRun) {
    const request = asObj(result.request);
    const warnings = request.auth ? [] : ["No credentials: set CHAT_EL_SESSION, or CHAT_EL_USERNAME and CHAT_EL_PASSWORD."];
    log("Dry run: nothing was sent.");
    log(`  ${String(request.method)} ${String(request.url)}${request.rpc ? ` ${String(request.rpc)}` : ""}`);
    for (const [key, value] of Object.entries(asObj(request.body))) {
      log(`  ${key.padEnd(11)}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
    }
    log(`  auth       : ${String(request.auth ?? "none")}`);
    for (const warning of warnings) log(`WARNING: ${warning}`);
    return { ok: true, dryRun: true, command, request, warnings };
  }

  logResult(command, tool, result, log);
  return { ok: true, command, result };
}

async function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes("--json");
  try {
    const { command, values, flags } = parseArgs(argv);
    if (flags.has("help") || command === "help") {
      process.stdout.write(HELP);
      return;
    }
    if (command !== "upload" && !APP_COMMANDS.includes(command)) {
      throw new UsageError(`Unknown command: ${command}. Run with --help for usage.`);
    }
    loadEnv();
    // In --json mode stdout holds only the JSON object; progress lines go to stderr.
    const log = json ? (line: string) => console.error(line) : (line: string) => console.log(line);
    const output =
      command === "upload"
        ? await upload(values, flags.has("dry-run"), log)
        : await appCommand(command, values, flags, log);
    if (json) console.log(JSON.stringify(output, null, 2));
  } catch (err) {
    if (!(err instanceof UsageError || err instanceof ToolError)) {
      console.error(err);
      process.exit(1);
    }
    const status = err instanceof ToolError ? err.status : undefined;
    const code = err instanceof ToolError ? err.code : undefined;
    if (json) {
      console.log(
        JSON.stringify({ ok: false, error: err.message, ...(status ? { status } : {}), ...(code ? { code } : {}) }, null, 2),
      );
    } else {
      const detail = status ? ` (HTTP ${status}${code ? `, ${code}` : ""})` : "";
      console.error(`ERROR: ${err.message}${detail}`);
    }
    process.exit(1);
  }
}

main();
