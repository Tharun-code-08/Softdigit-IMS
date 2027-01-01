import { describe, expect, it } from 'vitest';
import { lateWords, toBillAgeingPage } from './bill-ageing';

const answer = {
  summary: { totalCustomers: 3, totalOutstanding: 1500, totalOverdue: 500 },
  items: [{ customerId: 'c1', customerName: 'Rao Stores', totalOutstanding: 1000, overdueAmount: 500, overdueInvoiceCount: 2, oldestOverdueDays: 40 }],
  pagination: { page: 1, limit: 2, totalCount: 3 },
};

describe('what customers owe, from their unpaid bills', () => {
  it('reads the totals and each customer', () => {
    expect(toBillAgeingPage(answer, 1)).toMatchObject({ customers: 3, outstanding: 1500, overdue: 500, next: 2, rows: [{ customerId: 'c1', outstanding: 1000 }] });
  });

  it('stops at the last page and at an empty one', () => {
    expect(toBillAgeingPage(answer, 2).next).toBeNull();
    expect(toBillAgeingPage({ ...answer, items: [] }, 1).next).toBeNull();
    expect(toBillAgeingPage(undefined, 1)).toMatchObject({ rows: [], outstanding: 0, next: null });
  });

  it('says what is late in words', () => {
    expect(lateWords({ overdue: 500, overdueBills: 2, oldestDays: 40 })).toBe('2 bills overdue, oldest by 40 days');
    expect(lateWords({ overdue: 5, overdueBills: 1, oldestDays: 1 })).toBe('1 bill overdue, oldest by 1 day');
    expect(lateWords({ overdue: 0, overdueBills: 0, oldestDays: 0 })).toBe('Not due yet');
  });
});
