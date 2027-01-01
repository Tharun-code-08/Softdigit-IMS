import { describe, expect, it } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { marksOf } from '@/lib/kit/marks';
import { accountText, canRecord, effectiveMethod, emptyForm, formFromBody, isPayable, parseAmount, paymentBody, PAYMENT_NAMES, paymentPath, paymentProblems, recordedText } from './payment-form';

const TODAY = '2026-11-30';
const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const form = (extra: Partial<ReturnType<typeof emptyForm>> = {}) => ({ ...emptyForm(TODAY, 10000), method: 'Cash', ...extra });
/** The first thing that is wrong, or null. */
const problemOf = (extra: Partial<ReturnType<typeof emptyForm>> = {}) => Object.values(paymentProblems(form(extra), 10000, TODAY))[0] ?? null;

describe('Recording a payment on the phone (mobile 2.3)', () => {
  it('starts with the open balance and today', () => {
    expect(emptyForm(TODAY, 10000)).toEqual({ amount: '10000.00', date: TODAY, method: '', reference: '', remarks: '' });
    expect(emptyForm(TODAY).amount).toBe('');
  });

  it('asks how it was paid, and marks each wrong field', () => {
    expect(paymentProblems(emptyForm(TODAY, 10000), 10000, TODAY)).toEqual({ method: 'Choose how it was paid.' });
    expect(Object.keys(paymentProblems(form({ amount: '', date: '', method: ' ' }), 10000, TODAY))).toEqual(['amount', 'date', 'method']);
    const refused = { paymentDate: 'Too old', method: 'Required', invoiceId: 'Unknown' };
    expect(marksOf(refused, { names: PAYMENT_NAMES, fields: Object.keys(emptyForm(TODAY)) })).toEqual({ marks: { date: 'Too old', method: 'Required' }, marked: ['paymentDate', 'method'] });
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

  it('brings back what an older version of the app kept', () => {
    const draft = { amount: '500.00', date: '2026-11-28', method: 'UPI', reference: 'UTR1', remarks: '', idempotencyKey: 'k1' };
    expect(restoredValues(emptyForm(TODAY), draft)).toEqual({ amount: '500.00', date: '2026-11-28', method: 'UPI', reference: 'UTR1', remarks: '' });
    // A save without an answer was kept as the bare request.
    expect(restoredValues(emptyForm(TODAY), formFromBody({ invoiceId: ID, receiptDate: '2026-11-28', amount: 500 }))).toMatchObject({ amount: '500.00', date: '2026-11-28', method: '' });
  });

  it('says so when what was sent again had been reversed meanwhile', () => {
    expect(recordedText({ number: 'RCPT-4', reversedAt: null })).toBe('RCPT-4 recorded');
    expect(recordedText({ number: 'RCPT-4', reversedAt: '2026-11-30T05:00:00Z' })).toMatch(/reversed since/);
    expect(recordedText(null)).toMatch(/sent before was saved/);
  });

  it('reads plain money amounts only', () => {
    expect(parseAmount('1,500.50')).toBe(1500.5);
    expect(parseAmount('1500')).toBe(1500);
    expect(parseAmount('15.505')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });

  it('checks the amount against what is open, and the date', () => {
    expect(problemOf()).toBeNull();
    expect(problemOf({ amount: '4000' })).toBeNull();
    expect(problemOf({ amount: '10000.01' })).toMatch(/more than is open/);
    expect(problemOf({ amount: '0' })).toMatch(/more than zero/);
    expect(problemOf({ amount: '' })).toMatch(/Enter the amount/);
    expect(problemOf({ date: '2026-12-01' })).toMatch(/future/);
    expect(problemOf({ date: '30/11/2026' })).toMatch(/Choose a date/);
    expect(problemOf({ reference: 'x'.repeat(101) })).toMatch(/100/);
  });

  it('sends what each server route takes', () => {
    const f = form({ amount: '4000', method: 'UPI', reference: ' UTR123 ' });
    expect(paymentBody('customer', ID, f)).toEqual({ invoiceId: ID, receiptDate: TODAY, amount: 4000, method: 'UPI', reference: 'UTR123', remarks: undefined });
    expect(paymentBody('supplier', ID, f)).toMatchObject({ supplierBillId: ID, paymentDate: TODAY, amount: 4000 });
    expect(paymentPath('customer')).toBe('/payments');
    expect(paymentPath('supplier')).toBe('/supplier-payments');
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
