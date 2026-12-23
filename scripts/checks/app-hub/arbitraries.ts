// Shared fast-check generators for the share-control checks. No checks of its own.
import fc from "fast-check";
import {
  STUDENT_SHARE_SCOPES,
  type CreatorShare,
  type SchoolSharePolicy,
  type ShareControls,
  type StoredShare,
} from "@/lib/share-control";

const hex = (prefix: string, n: number) => `${prefix}${String(n).padStart(24 - prefix.length, "0")}`;

/** A small pool of class ids so generated shares and owner classes overlap. */
export const CLASS_POOL = Array.from({ length: 6 }, (_, i) => hex("c1a5", i + 1));

/** A fixed reference time and a small time range around it. */
export const T0 = Date.UTC(2027, 0, 15, 8, 0, 0);
const HOUR = 3600_000;

export const arbPolicy: fc.Arbitrary<SchoolSharePolicy> = fc.record({
  studentShareScope: fc.constantFrom(...STUDENT_SHARE_SCOPES),
  allowColleagueShare: fc.boolean(),
  allowCustomLogging: fc.boolean(),
});

/** Anything a stored appSharePolicy might be: missing, null, wrong types, valid. */
export const arbRawPolicy: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.constantFrom(1, "x", true, [] as unknown[]),
  fc.record(
    {
      studentShareScope: fc.oneof(fc.constantFrom(...STUDENT_SHARE_SCOPES), fc.constantFrom("all", 3, null)),
      allowColleagueShare: fc.oneof(fc.boolean(), fc.constantFrom("yes", 0, null)),
      allowCustomLogging: fc.oneof(fc.boolean(), fc.constantFrom("no", 1, null)),
    },
    { requiredKeys: [] },
  ),
);

export const arbClassIds: fc.Arbitrary<string[]> = fc.subarray(CLASS_POOL);

const arbDateNear: fc.Arbitrary<Date> = fc.integer({ min: -6, max: 6 }).map((h) => new Date(T0 + h * HOUR));

export const arbControls: fc.Arbitrary<ShareControls> = fc.record({
  sharePaused: fc.boolean(),
  shareStartsAt: fc.option(arbDateNear, { nil: null }),
  shareEndsAt: fc.option(arbDateNear, { nil: null }),
  speechEnabled: fc.boolean(),
  customLoggingEnabled: fc.boolean(),
});

/** Partial documents as `.lean()` might read them: fields missing, null or wrongly typed. */
export const arbRawControls: fc.Arbitrary<Record<string, unknown>> = fc.record(
  {
    sharePaused: fc.oneof(fc.boolean(), fc.constantFrom(null, "true", 1)),
    shareStartsAt: fc.oneof(arbDateNear, fc.constant(null), arbDateNear.map((d) => d.toISOString()), fc.constant("nope")),
    shareEndsAt: fc.oneof(arbDateNear, fc.constant(null), arbDateNear.map((d) => d.getTime()), fc.constant({})),
    speechEnabled: fc.oneof(fc.boolean(), fc.constantFrom(null, "false", 0)),
    customLoggingEnabled: fc.oneof(fc.boolean(), fc.constantFrom(null, "true", 1)),
  },
  { requiredKeys: [] },
);

export const arbCreatorShare: fc.Arbitrary<CreatorShare> = fc.record({
  sharedWithStudents: fc.boolean(),
  sharedClassIds: arbClassIds,
  sharedWithColleagues: fc.boolean(),
});

export const arbStored: fc.Arbitrary<StoredShare> = fc
  .tuple(arbCreatorShare, arbControls)
  .map(([s, c]) => ({ ...s, ...c }));

/** `now` biased to the window edges: each bound and one millisecond either side. */
export function arbNowNear(c: Pick<ShareControls, "shareStartsAt" | "shareEndsAt">): fc.Arbitrary<Date> {
  const edges: number[] = [];
  for (const d of [c.shareStartsAt, c.shareEndsAt]) {
    if (d) edges.push(d.getTime() - 1, d.getTime(), d.getTime() + 1);
  }
  const free = fc.integer({ min: -8, max: 8 }).map((h) => new Date(T0 + h * HOUR));
  return edges.length > 0 ? fc.oneof(fc.constantFrom(...edges).map((t) => new Date(t)), free) : free;
}

/** Controls together with a `now` near their edges. */
export const arbControlsAndNow: fc.Arbitrary<{ c: ShareControls; now: Date }> = arbControls.chain((c) =>
  arbNowNear(c).map((now) => ({ c, now })),
);
