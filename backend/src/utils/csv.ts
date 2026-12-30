/** Quote fields and neutralize spreadsheet formulas, including whitespace prefixes. */
export function escapeCsvCell(value: unknown): string {
  const text = value == null ? "" : Array.isArray(value) ? value.join("; ") : String(value);
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g, '""') + '"';
}
