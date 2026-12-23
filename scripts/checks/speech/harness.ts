// Tiny check harness for scripts/checks/speech/*.check.ts.
import { randomBytes } from "node:crypto";
import fc from "fast-check";

type Fn = () => void | Promise<void>;
const registered: { name: string; fn: Fn }[] = [];

/** Register an example check (sync or async). */
export function check(name: string, fn: Fn): void {
  registered.push({ name, fn });
}

/** Register a property check: fc.assert with at least 100 runs. */
export function prop<T>(
  name: string,
  arbitrary: fc.Arbitrary<T>,
  predicate: (value: T) => boolean | void,
  opts: { numRuns?: number } = {},
): void {
  const numRuns = Math.max(100, opts.numRuns ?? 100);
  registered.push({
    name,
    fn: () => {
      fc.assert(fc.property(arbitrary, (v) => predicate(v) !== false), { numRuns });
    },
  });
}

/** prop for async predicates. */
export function propAsync<T>(
  name: string,
  arbitrary: fc.Arbitrary<T>,
  predicate: (value: T) => Promise<boolean | void>,
  opts: { numRuns?: number } = {},
): void {
  const numRuns = Math.max(100, opts.numRuns ?? 100);
  registered.push({
    name,
    fn: async () => {
      await fc.assert(fc.asyncProperty(arbitrary, async (v) => (await predicate(v)) !== false), { numRuns });
    },
  });
}

export async function runRegistered(): Promise<{ passed: number; failed: number }> {
  let passed = 0;
  let failed = 0;
  for (const { name, fn } of registered) {
    try {
      await fn();
      passed++;
    } catch (error) {
      failed++;
      console.error(`FAIL  ${name}`);
      console.error(error instanceof Error ? error.message.slice(0, 2000) : error);
    }
  }
  return { passed, failed };
}

/** Hex strings (fast-check 4 has no hexaString). */
export function hexString(minLength: number, maxLength: number): fc.Arbitrary<string> {
  return fc.string({ unit: fc.constantFrom(..."0123456789abcdef".split("")), minLength, maxLength });
}

/** A random 32-character hex string standing in for the Azure key. */
export function fakeKey(): string {
  return randomBytes(16).toString("hex");
}
