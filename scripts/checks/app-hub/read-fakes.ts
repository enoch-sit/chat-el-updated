// Sift-backed log stores and a loader for the log read checks. No checks of its own.
import fc from "fast-check";
import sift from "sift";
import { jsonError } from "@/lib/custom-tools";
import { permissionsFor, type AppViewer } from "@/lib/custom-tools-policy";
import type { LogReadDeps } from "@/lib/app-logs/read-handler";
import type { ApiLogItem, CustomLogItem } from "@/lib/app-logs/types";
import { ownerOf, toRecord, toSiftable, type AppDoc, type Policies } from "./fakes";
import { sessionOf } from "./log-fakes";

export const READ_APP = "ee00000000000000000000a1";
const T = Date.UTC(2027, 0, 15, 8, 0, 0);


let n = 0;
const nextId = () => (n += 1).toString(16).padStart(24, "0");

const arbActor = fc.record({
  userId: fc.constantFrom("a10000000000000000000001", "a50000000000000000000001"),
  displayName: fc.constantFrom("Ann", "Bob"),
  role: fc.constantFrom("student", "teacher", "admin"),
  schoolId: fc.constantFrom<string | null>("5c0a00000000000000000001", "5c0b00000000000000000002", null),
});
/** Few distinct times so many records share createdAt. */
const arbCreated = fc.integer({ min: -5, max: 0 }).map((k) => new Date(T + k * 60_000));

export const arbApiRow: fc.Arbitrary<ApiLogItem> = fc.tuple(arbActor, arbCreated, fc.boolean(), fc.constantFrom("tts", "share.update")).map(
  ([a, at, ok, op]) => ({
    type: "api",
    id: nextId(),
    createdAt: at.toISOString(),
    kind: op === "tts" ? "speech" : "share",
    operation: op,
    endpoint: op === "tts" ? "/api/speech/tts" : null,
    status: op === "tts" ? (ok ? 200 : 502) : null,
    ok,
    errorCode: ok ? null : "speech_failed",
    latencyMs: op === "tts" ? 10 : null,
    locale: op === "tts" ? "en-US" : null,
    characters: 0,
    audioSeconds: 0,
    changes: null,
    changedFields: [],
    targetCount: null,
    ...a,
  }),
);

export const arbCustomRow: fc.Arbitrary<CustomLogItem> = fc
  .tuple(arbActor, arbCreated, fc.constantFrom("info", "warn", "error") as fc.Arbitrary<"info" | "warn" | "error">)
  .map(([a, at, level]) => ({ type: "custom", id: nextId(), createdAt: at.toISOString(), level, event: "quiz.done", data: { s: 1 }, ...a }));

/** Collections stored as sift-filterable rows (appId, Date createdAt, string _id). */
export function makeStore(api: ApiLogItem[], custom: CustomLogItem[], appId = READ_APP) {
  type Stored = Record<string, unknown> & { _id: string; createdAt: Date };
  const asRow = (r: ApiLogItem | CustomLogItem): Stored => ({ ...r, appId, _id: r.id, createdAt: new Date(r.createdAt) });
  const apiRows = api.map(asRow);
  const customRows = custom.map(asRow);
  const calls = { api: 0, custom: 0 };
  function find<T>(rows: Stored[], filter: Record<string, unknown>, limit: number): T[] {
    const match = sift(toSiftable(filter) as Parameters<typeof sift>[0]);
    return rows
      .filter((r) => match(r))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a._id < b._id ? 1 : a._id > b._id ? -1 : 0))
      .slice(0, limit)
      .map((r) => {
        const { appId: _a, _id: _i, ...rest } = r;
        return { ...rest, createdAt: r.createdAt.toISOString() } as unknown as T;
      });
  }
  return {
    calls,
    findApi: async (filter: Record<string, unknown>, limit: number) => {
      calls.api++;
      return find<ApiLogItem>(apiRows, filter, limit);
    },
    findCustom: async (filter: Record<string, unknown>, limit: number) => {
      calls.custom++;
      return find<CustomLogItem>(customRows, filter, limit);
    },
  };
}
/** Read deps over the store; loadApp mirrors loadAppForViewer + the real policy. */
export function makeReadDeps(opts: {
  viewer: AppViewer | null;
  doc: AppDoc;
  policies?: Policies;
  store: ReturnType<typeof makeStore>;
  now?: number;
}): LogReadDeps {
  const policies = opts.policies ?? {};
  return {
    session: async () => (opts.viewer ? sessionOf(opts.viewer) : null),
    resolveViewer: async () =>
      opts.viewer ? { ok: true, viewer: opts.viewer } : { ok: false, response: jsonError("未登錄", 401, "unauthorized") },
    loadApp: async (viewer, id) => {
      if (id !== opts.doc._id) return { ok: false, response: jsonError("Not found", 404, "not_found") };
      const perms = permissionsFor(viewer, toRecord(opts.doc, policies), new Date(opts.now ?? T + 3600_000));
      if (!perms.canRead) return { ok: false, response: jsonError("Not found", 404, "not_found") };
      return {
        ok: true,
        app: { id: opts.doc._id, title: opts.doc.title, subject: opts.doc.subject ?? "math" },
        canEdit: perms.canEdit,
        ownerSchoolId: ownerOf(opts.doc)?.schoolId ?? null,
      };
    },
    findApi: opts.store.findApi,
    findCustom: opts.store.findCustom,
    now: () => opts.now ?? T + 3600_000,
  };
}

