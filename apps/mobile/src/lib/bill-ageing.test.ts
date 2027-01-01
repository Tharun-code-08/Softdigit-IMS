import { describe, expect, it } from 'vitest';
import { billAgeingSums, lateWords, toBillAgeingRow } from './bill-ageing';
import { readReport } from './report-page';

const answer = {
  summary: { totalCustomers: 3, totalOutstanding: 1500, totalOverdue: 500 },
  items: [{ customerId: 'c1', customerName: 'Rao Stores', totalOutstanding: 1000, overdueAmount: 500, overdueInvoiceCount: 2, oldestOverdueDays: 40 }],
  pagination: { page: 1, limit: 2, totalCount: 3 },
};
const read = readReport(billAgeingSums);

describe('what customers owe, from their unpaid bills', () => {
  it('reads the totals over all customers, and each customer', () => {
    const page = read({ success: true, data: answer }, toBillAgeingRow, null);
    expect(page).toMatchObject({ next: 2, summary: { customers: 3, outstanding: 1500, overdue: 500 } });
    expect(page.items).toMatchObject([{ customerId: 'c1', customerName: 'Rao Stores', outstanding: 1000, overdue: 500, overdueBills: 2, oldestDays: 40 }]);
  });

  it('stops at the last page and at an empty one', () => {
    expect(read(answer, toBillAgeingRow, 2).next).toBeNull();
    expect(read({ ...answer, items: [] }, toBillAgeingRow, 1).next).toBeNull();
    expect(read(undefined, toBillAgeingRow, 1)).toMatchObject({ items: [], summary: { outstanding: 0 }, next: null });
  });

  it('says what is late in words', () => {
    expect(lateWords({ overdue: 500, overdueBills: 2, oldestDays: 40 })).toBe('2 bills overdue, oldest by 40 days');
    expect(lateWords({ overdue: 5, overdueBills: 1, oldestDays: 1 })).toBe('1 bill overdue, oldest by 1 day');
    expect(lateWords({ overdue: 0, overdueBills: 0, oldestDays: 0 })).toBe('Not due yet');
  });
});
