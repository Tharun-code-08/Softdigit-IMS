import { describe, expect, it } from 'vitest';
import { billItems, billSupplierName, billToPay, newBillLine, receiptBillLines } from './bill-lines';

describe('expense bill lines', () => {
  const line = { ...newBillLine('l1'), description: 'Shop electricity', unitCost: '2,000', accountId: 'a1', accountLabel: '5100 Power' };

  it('sends what was typed; the server works out GST and TDS', () => {
    expect(billItems([line], true)).toEqual({ items: [{ description: 'Shop electricity', accountId: 'a1', quantity: 1, unitCost: 2000, gstRate: 18 }], problem: null });
  });

  it('needs an account on every line only once the books are active', () => {
    const noAccount = { ...line, accountId: '', accountLabel: '' };
    expect(billItems([noAccount], true).problem).toBe('Line 1 (Shop electricity): choose the account it is charged to.');
    expect(billItems([noAccount], false).items).toEqual([{ description: 'Shop electricity', quantity: 1, unitCost: 2000, gstRate: 18 }]);
  });

  it('names the line to fix', () => {
    expect(billItems([], false).problem).toBe('Add at least one line.');
    expect(billItems([{ ...line, description: ' ' }], false).problem).toBe('Line 1: describe what it is for.');
    expect(billItems([{ ...line, quantity: '0' }], false).problem).toMatch(/quantity greater than 0/);
    expect(billItems([{ ...line, unitCost: '' }], false).problem).toMatch(/enter the amount/);
    expect(billItems([{ ...line, gstRate: '' }], false).problem).toMatch(/choose the GST rate/);
  });
});

describe('what is still owed on a bill', () => {
  it('takes off payments, returns debited and TDS, never below zero', () => {
    expect(billToPay({ totalValue: 2360, paidValue: 1000, debitedValue: 118, tdsAmount: 40 })).toBe(1202);
    expect(billToPay({ totalValue: 100, paidValue: 100, debitedValue: 0, tdsAmount: 2 })).toBe(0);
  });
});

describe('supplier prices on a bill from a goods receipt', () => {
  it('sends only the prices typed; the rest stay at the receipt’s rate', () => {
    expect(receiptBillLines({ a: '52.5', b: '', c: ' ' })).toEqual({ lines: [{ grItemId: 'a', unitCost: 52.5 }], problem: null });
    expect(receiptBillLines({ a: 'x' }, { a: 'SKU-1' }).problem).toBe('SKU-1: enter the supplier’s price as a number.');
  });
});

describe('who a bill is from', () => {
  it('names a one-time seller by their own name', () => {
    const supplier = { supplierName: 'One Time Supplier' };
    expect(billSupplierName({ supplier, purchaseOrder: { oneTimeSupplierName: ' Ravi Stores ' } })).toBe('Ravi Stores');
    expect(billSupplierName({ supplier: { supplierName: 'Kumar Traders' }, purchaseOrder: { oneTimeSupplierName: null } })).toBe('Kumar Traders');
    expect(billSupplierName({ supplier: null })).toBe('Supplier');
  });
});
