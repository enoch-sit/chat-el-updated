// Source scans: the key is read in one server-only place and never exposed
// to client bundles.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { check } from "./harness";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

check("config.ts starts with import server-only", () => {
  assert.match(read("lib/speech/config.ts"), /^import "server-only";/);
});

check("no NEXT_PUBLIC_AZURE_SPEECH in app/, components/, lib/", () => {
  for (const dir of ["app", "components", "lib"]) {
    for (const file of walk(path.join(ROOT, dir))) {
      assert.ok(!readFileSync(file, "utf8").includes("NEXT_PUBLIC_AZURE_SPEECH"), file);
    }
  }
});

check("only lib/speech/config.ts reads AZURE_SPEECH_* from process.env", () => {
  for (const dir of ["app", "components", "lib"]) {
    for (const file of walk(path.join(ROOT, dir))) {
      const text = readFileSync(file, "utf8");
      if (/process\.env(\.AZURE_SPEECH|\[["']AZURE_SPEECH)/.test(text)) {
        assert.fail(`${path.relative(ROOT, file)} reads AZURE_SPEECH_* directly`);
      }
      if (text.includes("process.env") && /lib[\\/]speech[\\/]/.test(file)) {
        assert.ok(file.endsWith(path.join("lib", "speech", "config.ts")), `${file} reads process.env`);
      }
    }
  }
});
