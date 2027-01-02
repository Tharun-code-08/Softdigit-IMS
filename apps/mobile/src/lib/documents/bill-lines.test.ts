import { describe, expect, it } from 'vitest';
import { billItems, billLineProblems, billSupplierName, billToPay, newBillLine, receiptBillLines, receiptPriceProblems } from './bill-lines';

describe('expense bill lines', () => {
  const line = { ...newBillLine('l1'), description: 'Shop electricity', unitCost: '2,000', accountId: 'a1', accountLabel: '5100 Power' };

  it('sends what was typed; the server works out GST and TDS', () => {
    expect(billItems([line], true)).toEqual({ items: [{ description: 'Shop electricity', accountId: 'a1', quantity: 1, unitCost: 2000, gstRate: 18 }], problem: null });
  });

  it('needs an account on every line only once the books are active', () => {
    const noAccount = { ...line, accountId: '', accountLabel: '' };
    expect(billItems([noAccount], true).problem).toBe('Item 1 (Shop electricity): choose the account it is charged to.');
    expect(billItems([noAccount], false).items).toEqual([{ description: 'Shop electricity', quantity: 1, unitCost: 2000, gstRate: 18 }]);
  });

  it('names the line to fix', () => {
    expect(billItems([], false).problem).toBe('Add at least one item.');
    expect(billItems([{ ...line, description: ' ' }], false).problem).toBe('Item 1: describe what it is for.');
    expect(billItems([{ ...line, quantity: '0' }], false).problem).toMatch(/quantity greater than 0/);
    expect(billItems([{ ...line, unitCost: '' }], false).problem).toMatch(/enter the amount/);
    expect(billItems([{ ...line, gstRate: '' }], false).problem).toMatch(/choose the GST rate/);
  });
});

describe('what is wrong in the lines of a bill', () => {
  const line = { ...newBillLine('l1'), description: 'Shop electricity', unitCost: '2,000', accountId: 'a1' };

  it('is marked all at once, where it stands', () => {
    expect(billLineProblems([line, { ...line, description: ' ', accountId: '', quantity: '0', unitCost: '', gstRate: '' }], true)).toEqual({
      'lines.1.description': expect.any(String), 'lines.1.accountId': expect.any(String), 'lines.1.quantity': expect.any(String), 'lines.1.unitCost': expect.any(String), 'lines.1.gstRate': expect.any(String),
    });
  });

  it('agrees with what can be sent', () => {
    for (const more of [{}, { accountId: '' }, { quantity: 'two' }, { quantity: '-1' }, { unitCost: '0' }, { unitCost: 'x' }, { gstRate: '40' }]) {
      for (const requireAccounts of [true, false]) {
        const lines = [{ ...line, ...more }];
        expect([more, Object.keys(billLineProblems(lines, requireAccounts)).length === 0]).toEqual([more, billItems(lines, requireAccounts).items !== null]);
      }
    }
  });
});

describe('what is still owed on a bill', () => {
  it('takes off payments, returns debited and TDS, never below zero', () => {
    expect(billToPay({ totalValue: 2360, paidValue: 1000, debitedValue: 118, tdsAmount: 40 })).toBe(1202);
    expect(billToPay({ totalValue: 100, paidValue: 100, debitedValue: 0, tdsAmount: 2 })).toBe(0);
  });
});

describe('a bill from a goods receipt', () => {
  it('sends only the lines with a price or a GST rate of their own', () => {
    expect(receiptBillLines({ prices: { a: '52.5', b: '', c: ' ' }, rates: {} })).toEqual([{ grItemId: 'a', unitCost: 52.5 }]);
    expect(receiptBillLines({ prices: { a: '52.5' }, rates: { a: '12', b: '0', c: '' } })).toEqual([{ grItemId: 'a', unitCost: 52.5, gstRate: 12 }, { grItemId: 'b', gstRate: 0 }]);
  });

  it('marks a price that is no number', () => {
    expect(receiptPriceProblems({ prices: { a: 'x', b: '5', c: '' }, rates: {} })).toEqual({ 'prices.a': expect.stringMatching(/as a number/) });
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
