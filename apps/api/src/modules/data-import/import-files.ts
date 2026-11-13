import type { ImportDomain } from '@prisma/client';
import * as XLSX from 'xlsx';
import { IMPORT_DOMAINS } from './import-domains';

/**
 * Files the import centre hands back: the validation error report and the
 * sample file for each domain. Every text cell is neutralised against formula
 * injection, because users open these in spreadsheets.
 */
export type ReportFormat = 'csv' | 'xlsx';

export type IssueReportRow = {
  rowNumber: number | null;
  column: string | null;
  originalValue: string | null;
  code: string;
  severity: string;
  message: string;
  suggestion: string | null;
};

const REPORT_HEADERS = ['Row', 'Column', 'Original value', 'Severity', 'Error code', 'Explanation', 'Suggested correction'];

/** Prefixes text that a spreadsheet would evaluate as a formula. */
export function neutralize(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function csvCell(value: string | number | null): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'number' ? String(value) : neutralize(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: (string | number | null)[][]): Buffer {
  // A BOM so Excel opens UTF-8 text correctly.
  return Buffer.from(`\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`, 'utf8');
}

export function toXlsx(sheetName: string, rows: (string | number | null)[][]): Buffer {
  const safe = rows.map((r) => r.map((v) => (typeof v === 'string' ? neutralize(v) : v ?? '')));
  const sheet = XLSX.utils.aoa_to_sheet(safe);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName.slice(0, 31));
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

export function issueReport(issues: IssueReportRow[], format: ReportFormat): Buffer {
  const rows: (string | number | null)[][] = [
    REPORT_HEADERS,
    ...issues.map((i) => [i.rowNumber ?? 'File', i.column, i.originalValue, i.severity, i.code, i.message, i.suggestion]),
  ];
  return format === 'xlsx' ? toXlsx('Validation errors', rows) : toCsv(rows);
}

/** Example values per field, used for the downloadable sample files. */
const EXAMPLES: Record<ImportDomain, Record<string, string>[]> = {
  PRODUCTS: [
    { sku: 'SKU-1001', name: 'Basmati Rice 5kg', description: 'Long grain, aged 12 months', category: 'Staples', brand: 'Harvest', unit: 'BAG', barcode: '8901234567890', purchasePrice: '420.00', sellingPrice: '499.00', taxRate: '5', hsnCode: '1006', taxable: 'Yes', reorderLevel: '20', store: '', supplier: '', status: 'Active' },
  ],
  SUPPLIERS: [
    { code: 'SUP-001', name: 'Sunrise Traders', contactPerson: 'Asha Rao', email: 'orders@example.com', phone: '+919800000001', street: '12 Market Road', city: 'Bengaluru', state: 'Karnataka', postalCode: '560001', country: 'India', taxId: '', paymentTerms: 'Net 30' },
  ],
  CUSTOMERS: [
    { code: 'CUS-001', name: 'Green Leaf Cafe', email: 'accounts@example.com', phone: '+919800000002', street: '4 Lake View', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001', country: 'India', shippingAddress: '', taxId: '', creditLimit: '50000', paymentTerms: 'Net 15', store: '' },
  ],
  OPENING_STOCK: [
    { sku: 'SKU-1001', store: '', location: '', quantity: '120', unitCost: '420.00', value: '50400.00', effectiveDate: '2026-03-31' },
  ],
  OPENING_BALANCES: [
    { accountType: 'Customer', account: 'CUS-001', store: '', debit: '12500.00', credit: '', currency: '', date: '2026-03-31', memo: 'Unpaid invoices at go-live' },
    { accountType: 'Supplier', account: 'SUP-001', store: '', debit: '', credit: '8000.00', currency: '', date: '2026-03-31', memo: 'Bills due' },
    { accountType: 'Cash', account: 'Cash in hand', store: '', debit: '15000.00', credit: '', currency: '', date: '2026-03-31', memo: '' },
    { accountType: 'Bank', account: 'Current account', store: '', debit: '240000.00', credit: '', currency: '', date: '2026-03-31', memo: '' },
  ],
};

/**
 * A sample file for a domain: one header per field (required ones marked) and
 * example rows. `fields` narrows the columns, as an industry template's sample
 * format does.
 */
export function sampleFile(domain: ImportDomain, format: ReportFormat, fields?: readonly string[]): Buffer {
  const definition = IMPORT_DOMAINS[domain];
  const chosen = definition.fields.filter((f) => f.required || !fields || fields.includes(f.key));
  const rows: (string | number | null)[][] = [
    chosen.map((f) => f.label),
    ...EXAMPLES[domain].map((example) => chosen.map((f) => example[f.key] ?? '')),
  ];
  return format === 'xlsx' ? toXlsx(definition.label, rows) : toCsv(rows);
}
