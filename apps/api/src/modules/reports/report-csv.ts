/** Quote every value and prevent spreadsheet formula execution on text cells. */
export function reportCsvCell(value: unknown): string {
  const text = value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
  const safe = typeof value !== 'number' && /^[\s]*[=+@-]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}
