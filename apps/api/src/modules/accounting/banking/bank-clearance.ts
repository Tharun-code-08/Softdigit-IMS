import { Prisma } from '@prisma/client';
import { reportCsvCell } from '../../reports/report-csv';

/** A posting in the bank clearance summary. */
export type ClearanceRow = {
  id: string;
  side: 'IN' | 'OUT';
  amount: string;
  postingDate: string;
  reference: string | null;
  outsideReference: string | null;
  description: string | null;
  sourceType: string;
  sourceId: string;
  against: string | null;
  clearedOn: string | null;
  method: 'MANUAL' | 'AUTO' | 'RULE' | 'CLEARED' | null;
  daysToClear: number | null;
};

const D = (v: string) => new Prisma.Decimal(v);
const ZERO = new Prisma.Decimal(0);

/** Money in and out, cleared and not, with counts. */
export function clearanceTotals(rows: ClearanceRow[]) {
  const total = (side: 'IN' | 'OUT', cleared: boolean) => {
    const picked = rows.filter((r) => r.side === side && Boolean(r.clearedOn) === cleared);
    return { count: picked.length, amount: picked.reduce((a, r) => a.add(D(r.amount)), ZERO).toFixed(2) };
  };
  return {
    count: rows.length,
    clearedIn: total('IN', true),
    clearedOut: total('OUT', true),
    unclearedIn: total('IN', false),
    unclearedOut: total('OUT', false),
  };
}

const SOURCE: Record<string, string> = { PAYMENT_RECEIPT: 'Customer receipt', CUSTOMER_REFUND: 'Money back to customer', SUPPLIER_PAYMENT: 'Supplier payment', JOURNAL_ENTRY: 'Journal', PAYMENT_ENTRY: 'Payment entry', PAYROLL_PAYMENT: 'Salary', PAYROLL_ADVANCE: 'Advance to staff', PAYROLL_DUES: 'PF, ESI or tax' };
const METHOD: Record<string, string> = { AUTO: 'Matched automatically', MANUAL: 'Matched by hand', RULE: 'Matched by a rule', CLEARED: 'Cleared by hand' };

/** The clearance summary as CSV (one row per posting; text cells guarded against spreadsheet formulas). */
export function clearanceCsv(rows: ClearanceRow[]): string {
  const header = ['Posting date', 'Document', 'Number', 'Cheque / UTR', 'Against', 'Description', 'Money in', 'Money out', 'Cleared on', 'How', 'Days to clear'];
  const lines = rows.map((r) => [
    r.postingDate,
    SOURCE[r.sourceType] ?? r.sourceType,
    r.reference ?? '',
    r.outsideReference ?? '',
    r.against ?? '',
    r.description ?? '',
    r.side === 'IN' ? Number(r.amount) : '',
    r.side === 'OUT' ? Number(r.amount) : '',
    r.clearedOn ?? '',
    r.method ? METHOD[r.method] : 'Not cleared',
    r.daysToClear ?? '',
  ]);
  return [header, ...lines].map((cells) => cells.map(reportCsvCell).join(',')).join('\r\n') + '\r\n';
}
