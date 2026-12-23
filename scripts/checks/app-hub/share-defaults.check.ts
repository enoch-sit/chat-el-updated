// Feature: teacher-app-hub-logs-share, Property 1: Defaults resolution for policies and share controls
import assert from "node:assert/strict";
import {
  DEFAULT_SHARE_CONTROLS,
  DEFAULT_SHARE_POLICY,
  resolveShareControls,
  resolveSharePolicy,
  STUDENT_SHARE_SCOPES,
} from "@/lib/share-control";
import { check, prop } from "../speech/harness";
import { arbRawControls, arbRawPolicy } from "./arbitraries";

prop("resolveSharePolicy keeps valid fields and defaults the rest", arbRawPolicy, (raw) => {
  const p = resolveSharePolicy(raw);
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const scopeOk = typeof r.studentShareScope === "string" && (STUDENT_SHARE_SCOPES as readonly string[]).includes(r.studentShareScope);
  assert.equal(p.studentShareScope, scopeOk ? r.studentShareScope : DEFAULT_SHARE_POLICY.studentShareScope);
  assert.equal(
    p.allowColleagueShare,
    typeof r.allowColleagueShare === "boolean" ? r.allowColleagueShare : DEFAULT_SHARE_POLICY.allowColleagueShare,
  );
  assert.equal(
    p.allowCustomLogging,
    typeof r.allowCustomLogging === "boolean" ? r.allowCustomLogging : DEFAULT_SHARE_POLICY.allowCustomLogging,
  );
  assert.deepEqual(Object.keys(p).sort(), ["allowColleagueShare", "allowCustomLogging", "studentShareScope"]);
});

prop("resolveShareControls keeps valid fields and defaults the rest", arbRawControls, (raw) => {
  const c = resolveShareControls(raw);
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  assert.equal(c.sharePaused, bool(raw.sharePaused, false));
  assert.equal(c.speechEnabled, bool(raw.speechEnabled, true));
  assert.equal(c.customLoggingEnabled, bool(raw.customLoggingEnabled, true));
  const date = (v: unknown): number | null => {
    if (v instanceof Date) return v.getTime();
    if (typeof v === "string" && Number.isFinite(Date.parse(v))) return Date.parse(v);
    if (typeof v === "number" && Number.isFinite(v)) return v;
    return null;
  };
  assert.equal(c.shareStartsAt?.getTime() ?? null, date(raw.shareStartsAt));
  assert.equal(c.shareEndsAt?.getTime() ?? null, date(raw.shareEndsAt));
});

check("defaults: missing everything reads as the default policy and controls", () => {
  assert.deepEqual(resolveSharePolicy(undefined), { ...DEFAULT_SHARE_POLICY });
  assert.deepEqual(resolveSharePolicy(null), { ...DEFAULT_SHARE_POLICY });
  assert.deepEqual(resolveShareControls({}), { ...DEFAULT_SHARE_CONTROLS });
  assert.deepEqual(resolveShareControls(undefined), { ...DEFAULT_SHARE_CONTROLS });
  assert.deepEqual(DEFAULT_SHARE_CONTROLS, {
    sharePaused: false,
    shareStartsAt: null,
    shareEndsAt: null,
    speechEnabled: true,
    customLoggingEnabled: true,
  });
});
