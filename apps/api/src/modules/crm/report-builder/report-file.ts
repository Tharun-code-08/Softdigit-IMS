import { BadRequestException } from '@nestjs/common';
import { escapeHtml } from '../../../common/mail/escape-html';
import { renderHtmlToPdfBuffer } from '../../../common/pdf/html-to-pdf.service';
import { toCsv, toXlsx } from '../../data-import/import-files';
import { LIMITS } from './report-limits';
import type { Table } from './report-definition';
import type { Value } from './report-fields';

export const FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type Format = (typeof FORMATS)[number];
export type ReportFile = { filename: string; contentType: string; content: Buffer };

const TYPE: Readonly<Record<Format, string>> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** The name of a file from the name of a report: nothing that a mail header or a disk would read differently. */
const fileName = (name: string, format: Format) => `${name.replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim().slice(0, 60) || 'report'}.${format}`;

function page(name: string, asOf: string, table: Table): string {
  const row = (cells: Value[], tag: 'td' | 'th') => `<tr>${cells.map((cell) => `<${tag}${typeof cell === 'number' ? ' class="n"' : ''}>${escapeHtml(cell ?? '')}</${tag}>`).join('')}</tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{font:11px sans-serif;margin:24px}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 12px;color:#555}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:3px 6px;text-align:left;vertical-align:top}.n{text-align:right}tfoot td{font-weight:bold}
</style></head><body><h1>${escapeHtml(name)}</h1><p>As on ${escapeHtml(asOf)}</p>
<table><thead>${row(table.columns.map((column) => column.label), 'th')}</thead><tbody>${table.rows.map((cells) => row(cells, 'td')).join('')}</tbody>${table.total ? `<tfoot>${row(table.total, 'td')}</tfoot>` : ''}</table></body></html>`;
}

export async function reportFile(format: Format, name: string, asOf: string, table: Table): Promise<ReportFile> {
  const lines = (): (string | number | null)[][] => [[name], ['As on', asOf], [], table.columns.map((column) => column.label), ...table.rows, ...(table.total ? [table.total] : [])];
  const file = (content: Buffer): ReportFile => ({ filename: fileName(name, format), contentType: TYPE[format], content });
  if (format === 'csv') return file(toCsv(lines()));
  if (format === 'xlsx') return file(toXlsx('Report', lines()));
  if (table.rows.length > LIMITS.pdfLines) throw new BadRequestException('This is too long for a PDF. Download it as Excel.');
  return file(await renderHtmlToPdfBuffer(page(name, asOf, table), { pageSize: 'A4' }));
}
