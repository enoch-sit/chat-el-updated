// Body generators shared by the share PATCH checks. No checks of its own.
import fc from "fast-check";
import { CLASS_POOL, T0 } from "./arbitraries";

const HOUR = 3600_000;
export const NOW = new Date(T0);

/** ISO strings around NOW, with Z or an offset. */
export const arbIso: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: -5, max: 5 }), fc.constantFrom("Z", "+08:00", "-03:30"))
  .map(([h, off]) => {
    const t = new Date(T0 + h * HOUR);
    if (off === "Z") return t.toISOString();
    const sign = off[0] === "+" ? 1 : -1;
    const [hh, mm] = off.slice(1).split(":").map(Number);
    const shifted = new Date(t.getTime() + sign * (hh! * 60 + mm!) * 60_000);
    return shifted.toISOString().replace("Z", off);
  });

/** ISO strings strictly after NOW. */
export const arbFutureIso: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 6 })
  .map((h) => new Date(T0 + h * HOUR).toISOString());

/** Bodies made only of well-typed fields (each optional). */
export const arbTypedBody: fc.Arbitrary<Record<string, unknown>> = fc.record(
  {
    sharedWithStudents: fc.boolean(),
    classIds: fc.subarray([...CLASS_POOL, "not-an-id"]),
    sharedWithColleagues: fc.boolean(),
    paused: fc.boolean(),
    startsAt: fc.option(arbIso, { nil: null }),
    endsAt: fc.option(arbFutureIso, { nil: null }),
    speechEnabled: fc.boolean(),
    customLoggingEnabled: fc.boolean(),
  },
  { requiredKeys: [] },
);

/** Bodies that may also hold wrong types, dates without offsets and unknown keys. */
export const arbAnyBody: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom(null, undefined, 3, "x", [] as unknown[]),
  fc.record(
    {
      sharedWithStudents: fc.oneof(fc.boolean(), fc.constantFrom("true", 1, null)),
      classIds: fc.oneof(fc.subarray(CLASS_POOL), fc.constantFrom("c1", null, 5)),
      sharedWithColleagues: fc.oneof(fc.boolean(), fc.constantFrom("yes", 0)),
      paused: fc.oneof(fc.boolean(), fc.constantFrom("on", 1)),
      startsAt: fc.oneof(arbIso, fc.constant(null), fc.constantFrom("2027-01-15T08:00", "tomorrow", 5)),
      endsAt: fc.oneof(arbIso, fc.constant(null), fc.constantFrom("2027-01-15 09:00", "", 7)),
      speechEnabled: fc.oneof(fc.boolean(), fc.constantFrom("off", null)),
      customLoggingEnabled: fc.oneof(fc.boolean(), fc.constantFrom("on", 0)),
      unknownKey: fc.anything(),
    },
    { requiredKeys: [] },
  ),
);
