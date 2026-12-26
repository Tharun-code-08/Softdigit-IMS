import { reportCsvCell } from './report-csv';

export type ReportExportFormat = 'csv' | 'excel' | 'pdf';

/** Nested records become JSON text; primitives are passed through unmodified so
 * numeric signs stay numbers for reportCsvCell's formula-neutralizing rule and
 * exports mirror the report rows exactly. */
const flatten = (value: unknown): string | number | boolean => {
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value as string | number | boolean;
};

type Section = { name: string; rows: Record<string, unknown>[] };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);

/**
 * The report payload as the exporters read it. Some reports return a bare
 * array (inventory, shop summary) or nest their sections one level down
 * (store comparison returns `{ rows: { rows, valuation } }`); both used to
 * export as "No data" although the page showed rows.
 */
export function normalizeExportPayload(data: unknown): Record<string, unknown> {
  if (Array.isArray(data)) return { rows: data };
  if (!isPlainObject(data)) return {};
  if (isPlainObject(data.rows)) {
    const { rows: nested, ...rest } = data;
    return { ...rest, ...nested };
  }
  return data;
}

const collectSections = (data: Record<string, unknown>): Section[] => {
  const sections: Section[] = [];
  for (const key of [
    'rows', 'items', 'valuation', 'currencyTotals', 'stores', 'inventoryValuation', 'trend', 'topProducts',
    // Consolidated dashboard sections shown on the page.
    'customerOutstanding', 'supplierOutstanding', 'cashSummary', 'returnsByStore', 'inventoryByCategory',
  ]) {
    const value = data[key];
    if (Array.isArray(value) && value.length > 0 && value.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
      sections.push({ name: key, rows: value as Record<string, unknown>[] });
    }
  }
  if (sections.length === 0) {
    // Reports that return a scalars-only payload (overview, GST summary) export as key/value pairs.
    const scalars =
      data && typeof data === 'object'
        ? Object.entries(data)
            .filter(([, value]) => typeof value !== 'object' || value === null)
            .map(([field, value]) => ({ field, value: value as unknown }))
        : [];
    sections.push({ name: 'summary', rows: scalars });
    // Keep the object-shaped sections (byRate, hsn, net totals ...) that were skipped above.
    if (data && typeof data === 'object') {
      for (const [key, value] of Object.entries(data)) {
        if (Array.isArray(value) && value.length > 0 && value.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
          sections.push({ name: key, rows: value as Record<string, unknown>[] });
        } else if (isPlainObject(value) && Object.keys(value).length > 0 && Object.values(value).every((v) => !isPlainObject(v) && !Array.isArray(v))) {
          // A totals record (GST outward / B2B / B2C / credit notes / net) is one row of its own.
          sections.push({ name: key, rows: [value] });
        }
      }
    }
  }
  return sections;
};

const columnsOf = (rows: Record<string, unknown>[]): string[] => [
  ...new Set(rows.flatMap((row) => Object.keys(row ?? {}))),
];

const escapeXml = (value: string | number | boolean | null | undefined): string => {
  const text = value === null || value === undefined ? '' : String(value);
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
};

export function toCsv(data: Record<string, unknown>): string {
  const sections = collectSections(data);
  if (sections.every((section) => section.rows.length === 0)) return 'No data\n';
  const parts: string[] = [];
  for (const section of sections) {
    if (parts.length > 0) parts.push('');
    if (sections.length > 1) parts.push(reportCsvCell(`# ${section.name}`));
    const columns = columnsOf(section.rows);
    parts.push(columns.map(reportCsvCell).join(','));
    for (const row of section.rows) {
      parts.push(columns.map((column) => reportCsvCell(flatten((row ?? {})[column]))).join(','));
    }
  }
  return `${parts.join('\n')}\n`;
}

/**
 * Excel 2003 XML (SpreadsheetML). Opens natively in Excel, LibreOffice and
 * Google Sheets, escapes cell text, and avoids any binary/zip dependency.
 * Text is emitted as strings with formula-neutralizing sharedStrings omitted,
 * so spreadsheet formula injection cannot execute.
 */
export function toExcel(data: Record<string, unknown>, reportType: string): string {
  const sections = collectSections(data);
  const sheet = (section: Section, multiple: boolean) => {
    const columns = columnsOf(section.rows);
    const cell = (value: string | number | boolean) => `<Cell><Data ss:Type="String">${escapeXml(value)}</Data></Cell>`;
    const header = multiple ? [`${section.name}`] : [];
    const lines = [
      ...header.map(cell),
      columns.map(cell).join(''),
      ...section.rows.map((row) => columns.map((column) => cell(flatten((row ?? {})[column]))).join('')),
    ].join('</Row><Row>');
    return `<Worksheet ss:Name="${escapeXml(safeSheetName(section.name, reportType, multiple ? undefined : reportType))}"><Table>${lines ? `<Row>${lines}</Row>` : ''}</Table></Worksheet>`;
  };
  const multiple = sections.length > 1;
  const worksheets = sections
    .filter((section) => section.rows.length > 0)
    .map((section) => sheet(section, multiple))
    .join('');
  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${worksheets || `<Worksheet ss:Name="${escapeXml(safeSheetName('report', reportType))}"><Table><Row><Cell><Data ss:Type="String">No data</Data></Cell></Row></Table></Worksheet>`}
</Workbook>`;
}

const safeSheetName = (name: string, reportType: string, fallbackName?: string): string => {
  const base = fallbackName ?? `${reportType}-${name}`.slice(0, 31);
  return base.replace(/[\\/*?:[\]]/g, '_');
};

const escapeHtml = (value: string | number | boolean | null | undefined): string => escapeXml(value);

export async function toPdf(data: Record<string, unknown>, reportType: string): Promise<Buffer> {
  const sections = collectSections(data).filter((section) => section.rows.length > 0);
  const body = sections
    .map((section) => {
      const columns = columnsOf(section.rows);
      return `<h2>${escapeHtml(reportType)} — ${escapeHtml(section.name)}</h2><table><thead><tr>${columns
        .map((column) => `<th>${escapeHtml(column)}</th>`)
        .join('')}</tr></thead><tbody>${section.rows
        .map(
          (row) =>
            `<tr>${columns
              .map((column) => `<td>${escapeHtml(flatten((row ?? {})[column]))}</td>`)
              .join('')}</tr>`,
        )
        .join('')}</tbody></table>`;
    })
    .join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(reportType)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; margin: 24px; }
  h1 { font-size: 20px; }
  h2 { font-size: 14px; margin-top: 24px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #ccc; padding: 4px 6px; font-size: 11px; text-align: left; }
  th { background: #f3f4f6; }
  .meta { color: #6b7280; font-size: 11px; margin-bottom: 16px; }
</style></head><body>
<h1>Softdigits IMS — ${escapeHtml(reportType)} report</h1>
<p class="meta">Generated ${new Date().toISOString()} • Authorized tenant export</p>
${body || '<p>No data</p>'}
</body></html>`;
  const { renderHtmlToPdfBuffer } = await import('../../common/pdf/html-to-pdf.service');
  return renderHtmlToPdfBuffer(html);
}
