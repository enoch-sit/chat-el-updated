/**
 * Runner for the Azure Speech checks (npm run check:speech). Imports every
 * scripts/checks/speech/*.check.ts in name order, then runs the checks they
 * registered. No env vars, no MongoDB, no network: the Azure key in these
 * checks is a generated fake.
 *
 * Exits 1 if any check failed.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runRegistered } from "./speech/harness";

async function main() {
  // AbortSignal.timeout uses an unref'd timer; keep the loop alive while checks wait on it.
  const keepAlive = setInterval(() => {}, 1000);
  const dir = path.join(__dirname, "speech");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".check.ts"))
    .sort();
  for (const file of files) {
    await import(pathToFileURL(path.join(dir, file)).href);
  }
  const { passed, failed } = await runRegistered();
  if (passed + failed === 0) console.log("0 checks");
  else console.log(`speech: ${passed} checks passed, ${failed} failed (${files.length} files)`);
  if (failed > 0) process.exitCode = 1;
  clearInterval(keepAlive);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
