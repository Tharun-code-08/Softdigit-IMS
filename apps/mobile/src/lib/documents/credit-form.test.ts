import { describe, expect, it } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { creditBody, creditProblems, emptyCredit, isEmptyCredit, type CreditForm } from './credit-form';
import { freeLine, lineFromInvoice } from './sale-lines';

const TODAY = '2027-01-02';
const BILL = { invoiceId: 'i1', customerId: 'c1' };
const rice = lineFromInvoice({ lineNo: 1, productId: 'p1', description: 'Rice', quantity: '2', uom: 'KG', unitPrice: '50.00', gstRate: '5' });
const filled = (more: Partial<CreditForm> = {}): CreditForm => ({ ...emptyCredit(TODAY), reason: ' Price agreed lower ', lines: [rice], ...more });

describe('credit on a bill', () => {
  it('sends the lines at the GST of the bill, and nothing while something is missing', () => {
    expect(creditBody(filled(), BILL)).toEqual({ ...BILL, creditDate: TODAY, reason: 'Price agreed lower', items: [{ productId: 'p1', uom: 'KG', quantity: 2, unitPrice: 50, gstRate: 5 }] });
    for (const more of [{ reason: 'ok' }, { creditDate: '' }, { lines: [] }, { lines: [{ ...rice, quantity: '0' }] }]) expect(creditBody(filled(more), BILL)).toBeNull();
  });

  it('marks everything that is missing at once', () => {
    expect(creditProblems(emptyCredit(TODAY))).toEqual({ reason: 'Say why the credit is given', lines: 'Pick a line from the invoice, or add one' });
    expect(Object.keys(creditProblems(filled({ lines: [rice, freeLine('free-1')] })))).toEqual(['lines.1.description', 'lines.1.unitPrice']);
  });

  it('is worth keeping once there is a reason or a line', () => {
    expect([isEmptyCredit(emptyCredit(TODAY)), isEmptyCredit(filled({ lines: [] })), isEmptyCredit(filled({ reason: '' }))]).toEqual([true, false, false]);
  });

  it('comes back from the draft of an older version of the app', () => {
    const older = { key: 'm-cn-1', unconfirmed: false, reason: 'Discount', creditDate: '2026-12-31', lines: [rice] };
    expect(restoredValues(emptyCredit(TODAY), older)).toEqual({ reason: 'Discount', creditDate: '2026-12-31', lines: [rice] });
  });
});
