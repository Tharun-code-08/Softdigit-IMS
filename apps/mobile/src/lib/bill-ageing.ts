/**
 * What customers owe, from their unpaid bills (GET /reports/customer-aging): the ageing there is
 * while the books cannot give one. Pure rules, tested in bill-ageing.test.ts.
 */

export type BillAgeingRow = { customerId: string; customerName: string; outstanding: number; overdue: number; overdueBills: number; oldestDays: number };

export type BillAgeingPage = {
  rows: BillAgeingRow[];
  customers: number;
  outstanding: number;
  overdue: number;
  page: number;
  /** The next page to ask for, or null at the end. */
  next: number | null;
};

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const amount = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** One page of the server's answer (already out of the API envelope). `asked` is the page number asked for. */
export function toBillAgeingPage(raw: unknown, asked: number): BillAgeingPage {
  const body = record(raw);
  const summary = record(body.summary);
  const items = Array.isArray(body.items) ? body.items : [];
  const rows = items.map(record).map((item) => ({
    customerId: String(item.customerId ?? ''),
    customerName: String(item.customerName ?? ''),
    outstanding: amount(item.totalOutstanding),
    overdue: amount(item.overdueAmount),
    overdueBills: amount(item.overdueInvoiceCount),
    oldestDays: amount(item.oldestOverdueDays),
  }));
  const pagination = record(body.pagination);
  const limit = amount(pagination.limit);
  const total = amount(pagination.totalCount);
  return {
    rows,
    customers: amount(summary.totalCustomers),
    outstanding: amount(summary.totalOutstanding),
    overdue: amount(summary.totalOverdue),
    page: asked,
    next: rows.length > 0 && limit > 0 && asked * limit < total ? asked + 1 : null,
  };
}

/** "2 bills overdue, oldest by 40 days", or that nothing is late. */
export function lateWords(row: Pick<BillAgeingRow, 'overdue' | 'overdueBills' | 'oldestDays'>): string {
  if (row.overdue <= 0 || row.overdueBills <= 0) return 'Not due yet';
  const bills = row.overdueBills === 1 ? '1 bill overdue' : `${row.overdueBills} bills overdue`;
  return `${bills}, oldest by ${row.oldestDays === 1 ? '1 day' : `${row.oldestDays} days`}`;
}
