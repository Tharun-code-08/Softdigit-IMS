import { describe, expect, it } from 'vitest';
import { toInvoicePayments } from './invoice-payments';

describe('a bill’s receipts', () => {
  it('reads the date the server sends and marks a reversed one', () => {
    const rows = toInvoicePayments({
      payments: [
        { id: 'a', receiptNumber: 'RCPT-1', amount: '100.50', receiptDate: '2027-01-02', method: 'CASH', reversedAt: null },
        { id: 'b', amount: 40, receiptDate: '2027-01-03', reversedAt: '2027-01-04T10:00:00Z' },
      ],
    });
    expect(rows[0]).toEqual({ id: 'a', number: 'RCPT-1', amount: 100.5, date: '2027-01-02', method: 'CASH', reference: null, reversed: false });
    expect(rows[1]).toMatchObject({ number: null, reversed: true });
    expect(toInvoicePayments({})).toEqual([]);
    expect(toInvoicePayments(null)).toEqual([]);
  });
});
