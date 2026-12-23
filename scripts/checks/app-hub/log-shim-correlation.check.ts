// Feature: teacher-app-hub-logs-share, Property 16: Log shim correlation and resolve-only results
import assert from "node:assert/strict";
import fc from "fast-check";
import { LOG_SHIM_JS } from "@/components/custom-tools/log/log-shim";
import { LOG_RESULT_CODES } from "@/lib/app-logs/types";
import { check, propAsync } from "../speech/harness";
import { createLogShimHarness } from "./log-shim-harness";

type Call = { method: "log" | "info" | "warn" | "error" | "isAvailable"; data: unknown; level: unknown };
type Reply =
  | { kind: "own"; index: number; ok: boolean; code: unknown; available: unknown }
  | { kind: "unknownId" }
  | { kind: "wrongSource"; index: number }
  | { kind: "malformed"; index: number }
  | { kind: "none" };

const arbCall: fc.Arbitrary<Call> = fc.record({
  method: fc.constantFrom("log", "info", "warn", "error", "isAvailable"),
  data: fc.oneof(fc.jsonValue(), fc.constant(() => 1), fc.constant(undefined)),
  level: fc.constantFrom(undefined, "info", "warn", "error", "nope"),
});
const arbReply: fc.Arbitrary<Reply> = fc.oneof(
  fc.record({
    kind: fc.constant("own" as const),
    index: fc.nat(10),
    ok: fc.boolean(),
    code: fc.constantFrom(...LOG_RESULT_CODES, "weird", undefined),
    available: fc.boolean(),
  }),
  fc.constant({ kind: "unknownId" as const }),
  fc.record({ kind: fc.constant("wrongSource" as const), index: fc.nat(10) }),
  fc.record({ kind: fc.constant("malformed" as const), index: fc.nat(10) }),
  fc.constant({ kind: "none" as const }),
);

const CODES = new Set<string>(LOG_RESULT_CODES);
/** Objects made inside the vm have another realm's prototype. */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

propAsync(
  "every call settles once, never rejects, from its own reply or a 10 s timeout",
  fc.record({ calls: fc.array(arbCall, { minLength: 1, maxLength: 6 }), replies: fc.array(arbReply, { maxLength: 12 }) }),
  async ({ calls, replies }) => {
    const h = createLogShimHarness();
    const settled: { value: unknown; count: number; rejected: boolean }[] = [];
    calls.forEach((c, i) => {
      settled[i] = { value: undefined, count: 0, rejected: false };
      let p: Promise<unknown>;
      try {
        p = c.method === "isAvailable" ? h.api.isAvailable() : c.method === "log" ? h.api.log("ev", c.data, c.level) : h.api[c.method]("ev", c.data);
      } catch {
        assert.fail("a method threw");
      }
      assert.ok(p instanceof Promise || typeof (p as Promise<unknown>).then === "function");
      p.then(
        (v) => {
          settled[i]!.value = v;
          settled[i]!.count++;
        },
        () => {
          settled[i]!.rejected = true;
        },
      );
    });
    const ids = h.posted.map((m) => m.requestId);
    assert.equal(new Set(ids).size, ids.length, "distinct request ids");
    for (const id of ids) assert.ok(id.length >= 1 && id.length <= 64);
    const answeredBy = new Map<string, unknown>();
    for (const r of replies) {
      if (r.kind === "none") continue;
      if (r.kind === "unknownId") {
        h.reply(h.parent, { type: "chatel-log-result", requestId: "zzz", ok: true, result: { ok: true } });
        continue;
      }
      const msg = h.posted[r.index % Math.max(1, h.posted.length)];
      if (!msg) continue;
      if (r.kind === "wrongSource") {
        h.reply({}, { type: "chatel-log-result", requestId: msg.requestId, ok: true, result: { ok: true } });
        continue;
      }
      if (r.kind === "malformed") {
        h.reply(h.parent, { type: "chatel-log-result", requestId: msg.requestId, ok: false, error: "x" });
        if (!answeredBy.has(msg.requestId)) answeredBy.set(msg.requestId, { malformed: true });
        continue;
      }
      const data = r.ok
        ? { type: "chatel-log-result", requestId: msg.requestId, ok: true, result: msg.action === "status" ? { available: r.available } : { ok: true } }
        : { type: "chatel-log-result", requestId: msg.requestId, ok: false, error: { code: r.code } };
      h.reply(h.parent, data);
      if (!answeredBy.has(msg.requestId)) answeredBy.set(msg.requestId, r);
    }
    await h.flush();
    h.advance(10_000);
    await h.flush();
    let postIndex = 0;
    calls.forEach((c, i) => {
      const s = settled[i]!;
      assert.equal(s.rejected, false, "rejected");
      assert.equal(s.count, 1, "settles exactly once");
      // Calls with non-cloneable data are not posted.
      const posted = c.method === "isAvailable" || typeof c.data !== "function";
      const id = posted ? h.posted[postIndex++]?.requestId : undefined;
      const r = id ? answeredBy.get(id) : undefined;
      if (c.method === "isAvailable") {
        assert.equal(typeof s.value, "boolean");
        if (!r) assert.equal(s.value, false, "timeout -> false");
        return;
      }
      const v = s.value as { ok: boolean; code?: string };
      assert.ok(v.ok === true || (v.ok === false && CODES.has(v.code!)), JSON.stringify(v));
      if (!posted) assert.deepEqual(plain(v), { ok: false, code: "validation" });
      else if (!r) assert.deepEqual(plain(v), { ok: false, code: "timeout" });
    });
  },
);

check("frozen object, default level, not in a frame", async () => {
  const h = createLogShimHarness();
  assert.ok(Object.isFrozen(h.api));
  void h.api.log("quiz.done", { s: 1 });
  assert.equal(h.posted[0]!.payload.level, "info");
  assert.equal(h.posted[0]!.payload.data !== undefined, true);
  void h.api.warn("w");
  assert.equal(h.posted[1]!.payload.data, null, "omitted data -> null");
  const out = createLogShimHarness({ inFrame: false });
  assert.deepEqual(plain(await out.api.info("x")), { ok: false, code: "logging_unavailable" });
  assert.equal(await out.api.isAvailable(), false);
  assert.equal(out.posted.length, 0);
});

check("shim source uses no network API", () => {
  for (const banned of ["fetch(", "XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon", "import("]) {
    assert.ok(!LOG_SHIM_JS.includes(banned), banned);
  }
});
