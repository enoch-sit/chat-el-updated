// Conversions between `<input type="datetime-local">` values (browser local
// time, minute precision) and ISO 8601 strings in UTC. Pure.

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO string -> "YYYY-MM-DDTHH:mm" in local time; "" for null or invalid. */
export function toLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "YYYY-MM-DDTHH:mm" (local) -> ISO string in UTC; null for "" or invalid. */
export function fromLocalInputValue(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}
