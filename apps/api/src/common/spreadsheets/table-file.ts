import { BadRequestException } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { formatDay, parseDay } from '../../modules/payroll/pay-lines';
import { reportCsvCell } from '../../modules/reports/report-csv';

/** A table as a CSV, Excel or PDF file. What is in the columns is up to each report. */

export const FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type Format = (typeof FORMATS)[number];
export type Table = { columns: string[]; rows: (string | number)[][] };
export type Columns<T> = [name: string, value: (line: T) => string | number][];
/** What stands above the table of a PDF. The days are the first and the last one of the report. */
export type TableHeading = { company: string; title: string; from: string; to: string; shop: string | null; search: string | null; made: string };
export type TableFile = { name: string; type: string; content: Buffer };

export const TYPES: Record<Format, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};
/** More would keep the maker of the PDFs busy for everybody. */
const MAX_PDF_LINES = 2000;

export const fill = <T>(lines: T[], columns: Columns<T>): Table => ({ columns: columns.map(([name]) => name), rows: lines.map((line) => columns.map(([, value]) => value(line))) });

/** Below the table, in its first column: what the page says beside it, for whoever gets only the file. */
export const withNotes = ({ columns, rows }: Table, notes: string[]): Table => ({ columns, rows: [...rows, ...notes.map((note) => [note, ...columns.slice(1).map(() => '')])] });

/** With the mark that tells Excel the letters are UTF-8. */
export const csvOf = ({ columns, rows }: Table): Buffer => Buffer.from(`\uFEFF${[columns, ...rows].map((row) => row.map(reportCsvCell).join(',')).join('\r\n')}\r\n`);

/**
 * Words are text cells, so nothing in them can be a formula, and numbers can be added up. `staysText`: also when somebody edits a cell in
 * Excel, which else makes a number of an account number and loses its zeros.
 */
export function xlsxOf({ columns, rows }: Table, title: string, { staysText = false } = {}): Buffer {
  const all = [columns, ...rows];
  const sheet: XLSX.WorkSheet = { '!ref': XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: all.length - 1, c: columns.length - 1 } }) };
  all.forEach((row, r) => row.forEach((value, c) => { sheet[XLSX.utils.encode_cell({ r, c })] = typeof value === 'number' ? { t: 'n', v: value } : { t: 's', v: value, ...(staysText && { z: '@' }) }; }));
  sheet['!cols'] = columns.map((_, c) => ({ wch: Math.min(50, all.reduce((most, row) => Math.max(most, String(row[c]).length), 0) + 2) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, title);
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

const escape = (value: string | number) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const inWords = (day: string) => parseDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The page of a PDF. The names of the columns stand at the top of every sheet. */
export function htmlOf({ columns, rows }: Table, heading: TableHeading): string {
  const { company, title, from, to, shop, search, made } = heading;
  const about = [`${inWords(from)} to ${inWords(to)}`, shop ?? 'All shops', ...(search ? [`Search: ${search}`] : [])];
  const isNumber = columns.map((_, c) => typeof rows[0]?.[c] === 'number');
  const cells = (row: (string | number)[], tag: 'th' | 'td') => row.map((value, c) => `<${tag}${isNumber[c] ? ' class="n"' : ''}>${escape(value)}</${tag}>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title><style>
@page { size: A4 landscape; margin: 12mm; }
body { font-family: Arial, Helvetica, sans-serif; margin: 0; color: #1c1c1e; }
h1 { font-size: 18px; margin: 2px 0 4px; }
p { font-size: 11px; margin: 0 0 3px; color: #55555b; }
table { border-collapse: collapse; width: 100%; margin-top: 10px; }
th, td { border-bottom: 1px solid #d1d1d6; padding: 5px 6px; font-size: 10px; text-align: left; vertical-align: top; }
th { background: #f2f2f7; }
tr { break-inside: avoid; }
.n { text-align: right; }
</style></head><body><p>${escape(company)}</p><h1>${escape(title)}</h1><p>${about.map(escape).join(' &middot; ')}</p><p>Made on ${escape(made)}</p>
${rows.length ? `<table><thead><tr>${cells(columns, 'th')}</tr></thead><tbody>${rows.map((row) => `<tr>${cells(row, 'td')}</tr>`).join('')}</tbody></table>` : '<p>Nothing to show for this period.</p>'}
</body></html>`;
}

export const fileName = (report: string, from: Date, to: Date, format: Format) => `${report}-${formatDay(from)}-to-${formatDay(to)}.${format}`;

/** `page` is asked for only when it is a PDF. */
export async function contentOf(table: Table, format: Format, title: string, page: () => Promise<string>): Promise<Buffer> {
  if (format === 'csv') return csvOf(table);
  if (format === 'xlsx') return xlsxOf(table, title);
  const { length } = table.rows;
  if (length > MAX_PDF_LINES) {
    const message = `A PDF can have at most ${MAX_PDF_LINES} lines, and this report has ${length}. Choose Excel or CSV, or a shorter period.`;
    throw new BadRequestException({ message, details: { field: 'format' } });
  }
  // Loaded only when it is needed: it brings a whole browser.
  const { renderHtmlToPdfBuffer } = await import('../pdf/html-to-pdf.service');
  return renderHtmlToPdfBuffer(await page(), { pageSize: 'css' });
}
