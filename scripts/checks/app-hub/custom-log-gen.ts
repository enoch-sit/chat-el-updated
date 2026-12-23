// Payload generators for the custom log checks. No checks of its own.
import fc from "fast-check";

class Thing {
  x = 1;
}

/** Keys, mostly safe, sometimes unsafe. */
export const arbKey: fc.Arbitrary<string> = fc.oneof(
  { weight: 8, arbitrary: fc.string({ minLength: 1, maxLength: 8, unit: fc.constantFrom(..."abcxyz_09".split("")) }) },
  { weight: 1, arbitrary: fc.constantFrom("__proto__", "constructor", "prototype", "$where", "a.b", "nul\u0000", "k".repeat(65), "k".repeat(64)) },
);

/** JSON-ish values with occasional non-JSON leaves. */
export const arbData: fc.Arbitrary<unknown> = fc.letrec<{ v: unknown }>((tie) => ({
  v: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.constant(null),
    fc.boolean(),
    fc.double({ noNaN: false }),
    fc.integer(),
    fc.string({ maxLength: 20 }),
    fc.constantFrom<unknown>(Number.NaN, Number.POSITIVE_INFINITY, undefined, () => 1, new Date(0), new Thing(), "s".repeat(1001), "s".repeat(1000)),
    fc.array(tie("v"), { maxLength: 4 }),
    fc.dictionary(arbKey, tie("v"), { maxKeys: 4 }),
  ),
})).v;

export const arbPayload: fc.Arbitrary<unknown> = fc.oneof(
  fc.record(
    {
      level: fc.oneof(fc.constantFrom("info", "warn", "error"), fc.constantFrom("debug", "", 1)),
      event: fc.oneof(
        fc.constantFrom("quiz.completed", "step:1", "a", "A-b_c.d:e", "x".repeat(64)),
        fc.constantFrom("", ".bad", "x".repeat(65), "has space", "émoji", 5),
      ),
      data: arbData,
    },
    { requiredKeys: ["level", "event"] },
  ),
  fc.constantFrom<unknown>(null, "x", [], 3),
);
