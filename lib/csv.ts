/**
 * CSV helpers shared by the admin exports.
 *
 * Excel and Sheets treat a cell starting with `=`, `+`, `-`, `@`, tab or CR as a
 * formula, so a value carrying one could execute when an admin opens the file.
 * Names, chat messages and essays are all user-written, so text cells get a
 * leading apostrophe. Numbers are exempt (a negative cost would otherwise stop
 * being a number), which is safe because they cannot carry a payload.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  // Some numbers arrive pre-formatted as strings (e.g. costs), so "is it a
  // number?" has to be decided by parsing rather than by typeof — otherwise a
  // negative amount would be guarded and stop being numeric in the spreadsheet.
  const isNumeric = s.trim() !== "" && Number.isFinite(Number(s));
  const escaped = /^[=+\-@\t\r]/.test(s) && !isNumeric ? `'${s}` : s;
  return /[",\n\r]/.test(escaped) ? `"${escaped.replace(/"/g, '""')}"` : escaped;
}

/** One CSV line, including the trailing CRLF. */
export function csvLine(cells: unknown[]): string {
  return `${cells.map(csvCell).join(",")}\r\n`;
}

/** Prepended to every export so Excel opens the Chinese headers as UTF-8. */
export const CSV_BOM = "\uFEFF";

export function toCsv(header: string[], rows: unknown[][]): string {
  return CSV_BOM + csvLine(header) + rows.map(csvLine).join("");
}
