import { describe, expect, it } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { newBillLine } from './bill-lines';
import { billBody, billProblems, emptyBill, emptyReceiptBill, isEmptyBill, isOverdue, owedRows, receiptBillBody, receiptBillProblems, termsBody, type SupplierBillForm } from './supplier-bill-form';

const line = { ...newBillLine('l1'), description: 'Shop electricity', unitCost: '2000', accountId: 'a1', accountLabel: '5100 Power' };
const bill = (more: Partial<SupplierBillForm> = {}): SupplierBillForm => ({ ...emptyBill('main', '2027-01-02'), supplier: { id: 's1', supplierName: 'City Power' }, lines: [line], ...more });
const TERMS = [{ id: 't30' }];

describe('a bill without a goods receipt', () => {
  it('asks the preview only with what changes a total', () => {
    const form = bill({ supplierInvoiceNumber: ' CP-88 ', reverseCharge: true, dueDate: '2027-01-31', remarks: 'October', paymentTermsTemplateId: 't30' });
    expect(billBody(form, true)).toEqual({ shopId: 'main', supplierId: 's1', billDate: '2027-01-02', supplierInvoiceNumber: 'CP-88', reverseCharge: true, items: [{ description: 'Shop electricity', accountId: 'a1', quantity: 1, unitCost: 2000, gstRate: 18 }] });
    expect(termsBody(form, TERMS)).toEqual({ paymentTermsTemplateId: 't30', dueDate: '2027-01-31', remarks: 'October' });
  });

  it('leaves the terms to the supplier when none are chosen, or those of a draft are gone', () => {
    expect(termsBody(bill(), TERMS)).toEqual({});
    expect(termsBody(bill({ paymentTermsTemplateId: 'old' }), TERMS)).toEqual({});
  });

  it('marks what is missing, and is not asked about before', () => {
    expect(billProblems({ ...emptyBill('', ''), lines: [] }, true)).toEqual({ shopId: expect.any(String), supplier: expect.any(String), billDate: expect.any(String), lines: expect.any(String) });
    expect(billProblems(bill({ lines: [{ ...line, accountId: '' }] }), true)).toEqual({ 'lines.0.accountId': expect.any(String) });
    expect([billBody(bill({ supplier: null }), true), billBody(bill({ lines: [] }), true), billBody(bill({ lines: [{ ...line, accountId: '' }] }), true)]).toEqual([null, null, null]);
    expect(billProblems(bill(), true)).toEqual({});
  });

  it('comes back out of a draft of an older version of the app', () => {
    const kept = { shopId: 'town', supplier: { id: 's1', supplierName: 'City Power', supplierCode: 'S-1' }, billDate: '2026-12-30', supplierInvoiceNumber: 'CP-88', supplierInvoiceDate: '', reverseCharge: true, lines: [line], key: 'k' };
    const form = restoredValues(emptyBill('main', '2027-01-02'), kept);
    expect(form).toMatchObject({ shopId: 'town', reverseCharge: true, supplierInvoiceNumber: 'CP-88', lines: [line], dueDate: '', remarks: '' });
    expect(form).not.toHaveProperty('key');
    expect([isEmptyBill(form), isEmptyBill(emptyBill('main', '2027-01-02'))]).toEqual([false, true]);
  });

  it('is worth keeping once something is typed, also before there is a supplier', () => {
    const empty = emptyBill('main', '2027-01-02');
    expect([isEmptyBill({ ...empty, supplierInvoiceNumber: 'CP-88' }), isEmptyBill({ ...empty, remarks: 'October' }), isEmptyBill({ ...empty, shopId: 'town', remarks: ' ' })]).toEqual([false, false, true]);
  });
});

describe('a bill from a goods receipt', () => {
  it('sends nothing that was not typed: the server takes the date, the rates and the GST of the receipt', () => {
    expect(receiptBillBody(emptyReceiptBill())).toEqual({});
  });

  it('sends the prices and the GST rates of the supplier', () => {
    expect(receiptBillBody({ ...emptyReceiptBill(), billDate: '2027-01-01', prices: { a: '52.5' }, rates: { a: '12' } })).toEqual({ billDate: '2027-01-01', lines: [{ grItemId: 'a', unitCost: 52.5, gstRate: 12 }] });
  });

  it('is not asked about while a price is no number', () => {
    const form = { ...emptyReceiptBill(), prices: { a: 'x' } };
    expect([receiptBillBody(form), Object.keys(receiptBillProblems(form))]).toEqual([null, ['prices.a']]);
  });

  it('comes back out of a draft of an older version of the app', () => {
    expect(restoredValues(emptyReceiptBill(), { supplier: null, supplierInvoiceNumber: 'CP-88', supplierInvoiceDate: '', prices: { a: '52' } })).toMatchObject({ supplierInvoiceNumber: 'CP-88', prices: { a: '52' }, rates: {}, reverseCharge: false });
  });
});

it('says what the supplier is paid in the end', () => {
  const owed = { tds: null, payable: '2360', reverseCharge: false, reverseChargeTax: '0', blockedTax: '0.00' };
  expect(owedRows(owed).map(({ label }) => label)).toEqual(['You pay the supplier']);
  expect(owedRows({ ...owed, tds: { sectionCode: '194C', rate: '1.00', amount: '20' }, reverseCharge: true, blockedTax: '5' }).map(({ label }) => label)).toEqual(['TDS deducted (194C, 1%)', 'You pay the supplier', 'GST you pay the government', 'GST you cannot claim back']);
});

it('is overdue from the day after', () => {
  const open = { status: 'ISSUED', dueDate: '2027-01-02T00:00:00.000Z', toPay: 10 };
  expect([isOverdue(open, '2027-01-02'), isOverdue(open, '2027-01-03')]).toEqual([false, true]);
  expect([isOverdue({ ...open, toPay: 0 }, '2027-01-03'), isOverdue({ ...open, status: 'VOID' }, '2027-01-03'), isOverdue({ ...open, dueDate: null }, '2027-01-03')]).toEqual([false, false, false]);
});
