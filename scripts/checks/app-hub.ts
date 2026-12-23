/**
 * Runner for the Teacher App Hub, app logging and share control checks
 * (npm run check:app-hub). Imports every scripts/checks/app-hub/*.check.ts in
 * name order, then runs the checks they registered with the speech harness.
 * No env vars, no MongoDB, no network, no Azure key.
 *
 * Exits 1 if any check failed.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runRegistered } from "./speech/harness";

async function main() {
  const keepAlive = setInterval(() => {}, 1000);
  const dir = path.join(__dirname, "app-hub");
  let files: string[] = [];
  try {
    files = readdirSync(dir)
      .filter((f) => f.endsWith(".check.ts"))
      .sort();
  } catch {
    files = [];
  }
  for (const file of files) {
    await import(pathToFileURL(path.join(dir, file)).href);
  }
  const { passed, failed } = await runRegistered();
  if (passed + failed === 0) console.log("0 checks");
  else console.log(`app-hub: ${passed} checks passed, ${failed} failed (${files.length} files)`);
  if (failed > 0) process.exitCode = 1;
  clearInterval(keepAlive);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
