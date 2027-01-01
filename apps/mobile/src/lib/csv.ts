/** A list as a file that a spreadsheet opens. The website's lib/csv. */
export type CsvColumn<T> = { header: string; value: (row: T) => string | number | null | undefined };

/** Text a spreadsheet would run as a formula; negative numbers stay as they are. */
const FORMULA_START = /^(?:[=+@\t\r]|-(?![\d.]))/;

function escapeCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'string' && FORMULA_START.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** With the mark in front by which Excel knows that the letters are UTF-8. */
export function toCsv<T>(rows: readonly T[], columns: readonly CsvColumn<T>[]): string {
  const lines = [columns.map(({ header }) => escapeCell(header)), ...rows.map((row) => columns.map(({ value }) => escapeCell(value(row))))];
  return `\uFEFF${lines.map((cells) => cells.join(',')).join('\r\n')}`;
}
