// Source scan: the school PATCH validates the share policy before any write.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { check } from "../speech/harness";

const root = path.join(__dirname, "..", "..", "..");

check("school PATCH: parseSharePolicyPatch runs before User.updateMany and school.save()", () => {
  const src = readFileSync(path.join(root, "app/api/admin/schools/[id]/route.ts"), "utf8");
  const parse = src.indexOf("parseSharePolicyPatch(");
  assert.ok(parse > 0, "parseSharePolicyPatch is called");
  assert.ok(parse < src.indexOf("User.updateMany("), "before User.updateMany");
  assert.ok(parse < src.indexOf("school.save()"), "before school.save()");
  assert.ok(src.includes('code: "validation"'));
  assert.ok(src.includes("requireAdmin()"));
  assert.ok(!src.includes("CustomTool"), "no app document is touched");
  const list = readFileSync(path.join(root, "app/api/admin/schools/route.ts"), "utf8");
  assert.ok(list.includes("appSharePolicy: resolveSharePolicy(s.appSharePolicy)"));
});
