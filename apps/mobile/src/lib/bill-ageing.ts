import { fieldsOf, figure, words, type Fields } from '@/lib/report-page';

/**
 * What customers owe, from their unpaid bills (GET /reports/customer-aging): the ageing there is
 * while the books cannot give one. Pure rules, tested in bill-ageing.test.ts.
 */

export type BillAgeingRow = { customerId: string; customerName: string; outstanding: number; overdue: number; overdueBills: number; oldestDays: number };
export type BillAgeingSums = { customers: number; outstanding: number; overdue: number };

export function toBillAgeingRow(raw: unknown): BillAgeingRow {
  const row = fieldsOf(raw);
  return {
    customerId: words(row.customerId),
    customerName: words(row.customerName),
    outstanding: figure(row.totalOutstanding),
    overdue: figure(row.overdueAmount),
    overdueBills: figure(row.overdueInvoiceCount),
    oldestDays: figure(row.oldestOverdueDays),
  };
}

/** Over every customer, not only those of one page. */
export const billAgeingSums = (summary: Fields): BillAgeingSums => ({ customers: figure(summary.totalCustomers), outstanding: figure(summary.totalOutstanding), overdue: figure(summary.totalOverdue) });

/** "2 bills overdue, oldest by 40 days", or that nothing is late. */
export function lateWords(row: Pick<BillAgeingRow, 'overdue' | 'overdueBills' | 'oldestDays'>): string {
  if (row.overdue <= 0 || row.overdueBills <= 0) return 'Not due yet';
  const bills = row.overdueBills === 1 ? '1 bill overdue' : `${row.overdueBills} bills overdue`;
  return `${bills}, oldest by ${row.oldestDays === 1 ? '1 day' : `${row.oldestDays} days`}`;
}
