import { describe, expect, it } from 'vitest';
import { accountText, canRecord, effectiveMethod, emptyForm, formFromBody, isPayable, isUntouched, parseAmount, paymentBody, paymentFieldProblems, paymentNumber, paymentPath, paymentPdfUrl, paymentProblem, paymentProblems } from './payment-form';

const TODAY = '2026-11-30';
const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const form = (extra: Partial<ReturnType<typeof emptyForm>> = {}) => ({ ...emptyForm(TODAY, 10000), method: 'Cash', ...extra });

describe('Recording a payment on the phone (mobile 2.3)', () => {
  it('starts with the open balance and today', () => {
    expect(emptyForm(TODAY, 10000)).toEqual({ amount: '10000.00', date: TODAY, method: '', reference: '', remarks: '' });
    expect(emptyForm(TODAY).amount).toBe('');
  });

  it('asks how it was paid, and marks each wrong field', () => {
    expect(paymentProblems(emptyForm(TODAY, 10000), 10000, TODAY)).toEqual({ method: 'Choose how it was paid.' });
    expect(Object.keys(paymentProblems(form({ amount: '', date: '', method: ' ' }), 10000, TODAY))).toEqual(['amount', 'date', 'method']);
    expect(paymentFieldProblems({ paymentDate: 'Too old', method: 'Required', invoiceId: 'Unknown' })).toEqual({ date: 'Too old', method: 'Required' });
  });

  it('saves with cash until another method is chosen', () => {
    const modes = [{ name: 'HDFC', type: 'BANK', account: { code: '1100', name: 'HDFC Bank' } }, { name: 'Till cash', type: 'CASH', account: { code: '1000', name: 'Cash' } }];
    expect(effectiveMethod('', [])).toBe('Cash');
    expect(effectiveMethod('', modes)).toBe('Till cash');
    expect(effectiveMethod('HDFC', modes)).toBe('HDFC');
    expect(effectiveMethod('', [modes[0]])).toBe('');
    expect(accountText('HDFC', modes)).toBe('Account: 1100 HDFC Bank');
    expect(accountText('Cheque', modes)).toBeNull();
  });

  it('shows again exactly what was sent', () => {
    const sent = form({ amount: '4000', method: 'UPI', reference: 'UTR1' });
    expect(formFromBody(paymentBody('supplier', ID, sent))).toEqual({ ...sent, amount: '4000.00' });
  });

  it('keeps no draft until something is typed', () => {
    const start = emptyForm(TODAY, 10000);
    expect(isUntouched(start, start)).toBe(true);
    expect(isUntouched({ ...start, reference: 'UTR123' }, start)).toBe(false);
    expect(isUntouched({ ...start, amount: '5000' }, start)).toBe(false);
  });

  it('reads plain money amounts only', () => {
    expect(parseAmount('1,500.50')).toBe(1500.5);
    expect(parseAmount('1500')).toBe(1500);
    expect(parseAmount('15.505')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });

  it('checks the amount against what is open, and the date', () => {
    expect(paymentProblem(form(), 10000, TODAY)).toBeNull();
    expect(paymentProblem(form({ amount: '4000' }), 10000, TODAY)).toBeNull();
    expect(paymentProblem(form({ amount: '10000.01' }), 10000, TODAY)).toMatch(/more than is open/);
    expect(paymentProblem(form({ amount: '0' }), 10000, TODAY)).toMatch(/more than zero/);
    expect(paymentProblem(form({ amount: '' }), 10000, TODAY)).toMatch(/Enter the amount/);
    expect(paymentProblem(form({ date: '2026-12-01' }), 10000, TODAY)).toMatch(/future/);
    expect(paymentProblem(form({ date: '30/11/2026' }), 10000, TODAY)).toMatch(/YYYY-MM-DD/);
    expect(paymentProblem(form({ reference: 'x'.repeat(101) }), 10000, TODAY)).toMatch(/100/);
  });

  it('sends what each server route takes', () => {
    const f = form({ amount: '4000', method: 'UPI', reference: ' UTR123 ' });
    expect(paymentBody('customer', ID, f)).toEqual({ invoiceId: ID, receiptDate: TODAY, amount: 4000, method: 'UPI', reference: 'UTR123', remarks: undefined });
    expect(paymentBody('supplier', ID, f)).toMatchObject({ supplierBillId: ID, paymentDate: TODAY, amount: 4000 });
    expect(paymentPath('customer')).toBe('/payments');
    expect(paymentPath('supplier')).toBe('/supplier-payments');
  });

  it('finds the payment’s PDF and number', () => {
    expect(paymentPdfUrl('customer', ID)).toBe(`/documents/payment/${ID}/pdf`);
    expect(paymentPdfUrl('supplier', ID)).toBe(`/documents/supplier-payment/${ID}/pdf`);
    expect(paymentPdfUrl('customer', '../x')).toBeNull();
    expect(paymentNumber({ receiptNumber: 'RCPT-0004' })).toBe('RCPT-0004');
    expect(paymentNumber({ paymentNumber: 'SP-0002' })).toBe('SP-0002');
    expect(paymentNumber(null)).toBe('Payment');
  });

  it('offers recording only to people the server would let record it', () => {
    const modules = { payments: { usable: true }, 'supplier-payments': { usable: false } };
    expect(canRecord('customer', modules, (p) => p === 'billing:write')).toBe(true);
    expect(canRecord('customer', modules, () => false)).toBe(false);
    expect(canRecord('supplier', modules, () => true)).toBe(false);
    expect(canRecord('customer', undefined, (p) => p === 'shop:write')).toBe(true);
  });

  it('only issued or part-paid bills with something open can be paid', () => {
    expect(isPayable('ISSUED', 100)).toBe(true);
    expect(isPayable('PARTIALLY_PAID', 1)).toBe(true);
    expect(isPayable('PAID', 0)).toBe(false);
    expect(isPayable('VOID', 100)).toBe(false);
    expect(isPayable('ISSUED', 0)).toBe(false);
  });
});
