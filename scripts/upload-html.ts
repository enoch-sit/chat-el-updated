/**
 * Upload an HTML page from the command line, through the same API routes and
 * role checks as the web UI. See scripts/lib/html-upload.ts for how auth and
 * the server URL are resolved. Run with --help for the full usage text.
 *
 * Usage (from the project root, with `npm run dev` running):
 *
 *   npm run upload:html -- upload --target diagram --file ./page.html --title "分數加法"
 *   cat page.html | npm run upload:html -- upload --target diagram --file - --title "分數加法"
 *   npm run upload:html -- upload --target material --file ./page.html --title "Reading" \
 *     --subject english --dry-run --json
 *
 * The `upload` subcommand is the default, so the older form without it
 * (`npm run upload:html -- --target diagram --file ...`) still works.
 */
import { loadEnv } from "./lib/load-env";
import {
  MATERIAL_AUDIENCES,
  UploadError,
  configFromEnv,
  loadHtml,
  uploadDiagram,
  uploadMaterial,
  type ClientConfig,
  type HtmlSource,
} from "./lib/html-upload";

const HELP = `Usage: npm run upload:html -- [command] [options]

Commands:
  upload    Upload an HTML page (default when no command is given)
  help      Show this help

Upload options:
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

General options:
  --dry-run   validate and print the request without sending it
  --json      print the result (or error) as one JSON object on stdout
  -h, --help  show this help

Environment (real env, or .env.development.local / .env.local / .env):
  CHAT_EL_BASE_URL        default http://localhost:3000
  CHAT_EL_SESSION         session cookie value, or
  CHAT_EL_USERNAME / CHAT_EL_PASSWORD   a local account
  CHAT_EL_ALLOW_REMOTE=1  allow a non-localhost https server

Examples:
  npm run upload:html -- --target diagram --file ./page.html --title "分數加法"
  cat page.html | npm run upload:html -- upload --target diagram --file - --title "分數加法"
  npm run upload:html -- upload --target material --file ./page.html --title Reading \\
    --subject english --audience both --dry-run --json
`;

const VALUE_FLAGS = ["target", "file", "title", "filename", "toolKey", "subject", "audience", "description"];
const BOOLEAN_FLAGS = ["dry-run", "json", "help"];
/** Names kept free for later commands; they need a subject-scoped app store first. */
const RESERVED_COMMANDS = ["list", "create", "share", "delete"];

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
    log("Saved 圖解.");
    log(`  toolKey : ${result.toolKey}`);
    log(`  title   : ${result.title}`);
    log(`  shared  : ${result.sharedWithStudents ? "yes" : "no"}`);
    return { ok: true, target, result };
  }

  const result = await uploadMaterial(config, {
    title,
    subject,
    source,
    audience,
    description: description || undefined,
  });
  log("Added learning material.");
  for (const key of ["id", "_id", "title", "subject", "audience", "filename", "size"]) {
    if (result[key] !== undefined) log(`  ${key.padEnd(9)}: ${String(result[key])}`);
  }
  return { ok: true, target, result };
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
    if (RESERVED_COMMANDS.includes(command)) {
      throw new UsageError(`The "${command}" command is not available yet. Only "upload" is supported.`);
    }
    if (command !== "upload") throw new UsageError(`Unknown command: ${command}. Run with --help for usage.`);
    loadEnv();
    // In --json mode stdout holds only the JSON object; progress lines go to stderr.
    const log = json ? (line: string) => console.error(line) : (line: string) => console.log(line);
    const output = await upload(values, flags.has("dry-run"), log);
    if (json) console.log(JSON.stringify(output, null, 2));
  } catch (err) {
    if (!(err instanceof UsageError || err instanceof UploadError)) {
      console.error(err);
      process.exit(1);
    }
    const status = err instanceof UploadError ? err.status : undefined;
    if (json) {
      console.log(JSON.stringify({ ok: false, error: err.message, ...(status ? { status } : {}) }, null, 2));
    } else {
      console.error(`ERROR: ${status ? `${err.message} (HTTP ${status})` : err.message}`);
    }
    process.exit(1);
  }
}

main();
