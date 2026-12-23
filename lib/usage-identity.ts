/** Who a usage record belongs to, denormalized from the live User (see lib/token-usage.ts). */
export interface UsageIdentity {
  displayName: string | null;
  role: string | null;
  schoolId: string | null;
  schoolName: string | null;
}
