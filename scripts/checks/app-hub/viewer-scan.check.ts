// Source scans of the log viewer and its pages.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { check } from "../speech/harness";

const root = path.join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

check("log viewer renders data as text, both pages use it, admin list links to it", () => {
  const viewer = read("components/app-logs/AppLogViewer.tsx");
  assert.ok(!viewer.includes("dangerouslySetInnerHTML"));
  assert.ok(viewer.includes("JSON.stringify(it.data, null, 2)"));
  for (const page of ["app/teacher/apps/[id]/logs/page.tsx", "app/admin/custom-tools/[id]/logs/page.tsx"]) {
    const src = read(page);
    assert.ok(src.includes("<AppLogViewer"), page);
    assert.ok(src.includes("await params"), page);
  }
  assert.ok(read("app/admin/custom-tools/page.tsx").includes("/admin/custom-tools/${encodeURIComponent(tool.id)}/logs"));
  assert.ok(read("app/page.tsx").includes('href: "/teacher/apps"'));
});
