import "server-only";
import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { DEFAULT_SHARE_POLICY, resolveSharePolicy, type SchoolSharePolicy } from "@/lib/share-control";
import { School } from "@/models/School";

/** School share policies by school id, in one School query; missing fields read as defaults. */
export async function loadSharePolicies(schoolIds: (string | null)[]): Promise<Map<string, SchoolSharePolicy>> {
  const ids = [...new Set(schoolIds.filter((id): id is string => !!id && mongoose.isValidObjectId(id)))];
  const policies = new Map<string, SchoolSharePolicy>();
  if (ids.length === 0) return policies;
  await connectDB();
  const schools = await School.find({ _id: { $in: ids } })
    .select({ appSharePolicy: 1 })
    .lean<{ _id: mongoose.Types.ObjectId; appSharePolicy?: unknown }[]>();
  for (const s of schools) policies.set(String(s._id), resolveSharePolicy(s.appSharePolicy));
  return policies;
}

/** One school's share policy; the defaults for no school or a missing school. */
export async function loadSharePolicy(schoolId: string | null): Promise<SchoolSharePolicy> {
  if (!schoolId) return { ...DEFAULT_SHARE_POLICY };
  return (await loadSharePolicies([schoolId])).get(schoolId) ?? { ...DEFAULT_SHARE_POLICY };
}
