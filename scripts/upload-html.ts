/**
 * Upload an HTML page from the command line, through the same API routes and
 * role checks as the web UI. See scripts/lib/html-upload.ts for how auth and
 * the server URL are resolved.
 *
 * Usage (from the project root, with `npm run dev` running):
 *
 *   Save as a 圖解 (teacher account; needs math:ai-diagram open):
 *     npm run upload:html -- --target diagram --file ./page.html --title "分數加法"
 *     npm run upload:html -- --target diagram --file ./page.html --title "分數加法" --toolKey fen-shu-abc123
 *
 *   Add to the learning-material pool (admin account):
 *     npm run upload:html -- --target material --file ./page.html --title "Reading" \
 *       --subject english --audience both --description "Week 3"
 *
 * Flags:
 *   --target       (required) diagram | material
 *   --file         (required) path to a .html or .htm file
 *   --title        (required)
 *   --toolKey      (diagram)  replace your existing 圖解 with this key
 *   --subject      (material, required) english | math | ... (checked by the route)
 *   --audience     (material) teacher | student | both (default both)
 *   --description  (material)
 *
 * Environment (real env, or .env.development.local / .env.local / .env):
 *   CHAT_EL_BASE_URL        default http://localhost:3000
 *   CHAT_EL_SESSION         session cookie value, or
 *   CHAT_EL_USERNAME / CHAT_EL_PASSWORD   a local account
 *   CHAT_EL_ALLOW_REMOTE=1  allow a non-localhost https server
 */

import { loadEnv } from "./lib/load-env";
import { UploadError, configFromEnv, uploadDiagram, uploadMaterial } from "./lib/html-upload";

type Args = Record<string, string | true>;

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i++;
    }
  }
  return args;
}

function str(args: Args, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value.trim() : "";
}

function fail(message: string): never {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

async function main() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));

  const target = str(args, "target");
  const file = str(args, "file");
  const title = str(args, "title");

  if (target !== "diagram" && target !== "material") fail("--target must be diagram or material.");
  if (!file) fail("--file is required.");
  if (!title) fail("--title is required.");

  const config = configFromEnv();
  console.log(`Server: ${config.baseUrl}`);

  if (target === "diagram") {
    const result = await uploadDiagram(config, {
      title,
      source: { filePath: file },
      toolKey: str(args, "toolKey") || undefined,
    });
    console.log("Saved 圖解.");
    console.log(`  toolKey : ${result.toolKey}`);
    console.log(`  title   : ${result.title}`);
    console.log(`  shared  : ${result.sharedWithStudents ? "yes" : "no"}`);
    return;
  }

  const subject = str(args, "subject");
  if (!subject) fail("--subject is required for --target material.");
  const result = await uploadMaterial(config, {
    title,
    subject,
    source: { filePath: file },
    audience: str(args, "audience") || undefined,
    description: str(args, "description") || undefined,
  });
  console.log("Added learning material.");
  for (const key of ["id", "_id", "title", "subject", "audience", "filename", "size"]) {
    if (result[key] !== undefined) console.log(`  ${key.padEnd(9)}: ${String(result[key])}`);
  }
}

main().catch((err) => {
  if (err instanceof UploadError) fail(err.status ? `${err.message} (HTTP ${err.status})` : err.message);
  console.error(err);
  process.exit(1);
});
