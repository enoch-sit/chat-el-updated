/**
 * Backfill script: stamp `subject: "math"` on CustomTool records written
 * before 老師自訂工具 became subject-scoped.
 *
 * Not required for correctness: lib/custom-tools-policy.ts already reads a
 * missing subject as math. Backfilling makes the stored records explicit.
 * Idempotent; only records with no `subject` field are touched.
 *
 * Dry run by default (counts only). Pass --apply to write.
 *
 * Usage (locally, reads MONGODB_URI from .env.local or .env):
 *   npx tsx scripts/backfill-custom-tool-subject.ts
 *   npx tsx scripts/backfill-custom-tool-subject.ts --apply
 */
import mongoose from "mongoose";
import { requireMongoUri } from "./lib/load-env";
import { CustomTool } from "../models/CustomTool";

const MONGODB_URI = requireMongoUri();
const APPLY = process.argv.includes("--apply");

async function main() {
  await mongoose.connect(MONGODB_URI);
  console.log(`Connected to MongoDB${APPLY ? "" : " (dry run)"}`);

  const filter = { subject: { $exists: false } };
  const total = await CustomTool.countDocuments(filter);
  console.log(`${total} custom tool(s) have no subject`);

  if (total > 0 && APPLY) {
    const result = await CustomTool.updateMany(filter, { $set: { subject: "math" } });
    console.log(`Done. matched=${result.matchedCount} updated=${result.modifiedCount}`);
  } else if (total > 0) {
    console.log("Dry run — nothing written. Re-run with --apply to set subject to math.");
  }

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error("Backfill failed:", err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
