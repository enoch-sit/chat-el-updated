// Source scans of the share UI: the app dialog replaces DiagramShareDialog for apps.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { check } from "../speech/harness";

const root = path.join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

check("Workspace and sidebar open AppShareControlDialog, not DiagramShareDialog", () => {
  for (const file of ["components/custom-tools/CustomToolsWorkspace.tsx", "components/CustomToolsSidebar.tsx"]) {
    const src = read(file);
    assert.ok(!src.includes("DiagramShareDialog"), `${file} still uses DiagramShareDialog`);
    assert.ok(src.includes('from "@/components/custom-tools/AppShareControlDialog"'), file);
  }
});

check("the Workspace header links to the Teacher App Hub for teachers", () => {
  const src = read("components/custom-tools/CustomToolsWorkspace.tsx");
  assert.ok(src.includes('href="/teacher/apps"'));
  assert.ok(src.includes('user?.role === "teacher"'));
});
