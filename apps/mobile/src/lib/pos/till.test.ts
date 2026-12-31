import { describe, expect, it } from 'vitest';
import { addToCart, changeDue, methodLabel, tillLines, tillMethods, tillPayments, tillRefusal } from './till';

const product = { id: 'p1', productCode: 'SKU-1', description: 'Widget', uom: 'PCS' };

describe('till cart', () => {
  it('adds a product, and one more on a second scan', () => {
    const once = addToCart([], product);
    expect(once).toEqual([{ productId: 'p1', label: 'SKU-1 — Widget', uom: 'PCS', quantity: '1', discount: '' }]);
    expect(addToCart(once, product)[0].quantity).toBe('2');
  });

  it('sends quantities and discounts, never a price', () => {
    const cart = [{ ...addToCart([], product)[0], quantity: '2', discount: '10' }];
    expect(tillLines(cart)).toEqual({ lines: [{ productId: 'p1', quantity: 2, discountAmount: 10 }], problem: null });
    expect(tillLines([]).problem).toMatch(/Scan or search/);
    expect(tillLines([{ ...cart[0], quantity: '0' }]).problem).toBe('SKU-1 — Widget: enter a quantity greater than 0.');
    expect(tillLines([{ ...cart[0], discount: 'x' }]).problem).toMatch(/discount as a number/);
  });
});

describe('till payments', () => {
  it('takes the till’s own methods, else cash, UPI and card', () => {
    expect(tillMethods(['cash', 'upi', 'CASH'])).toEqual(['CASH', 'UPI']);
    expect(tillMethods([])).toEqual(['CASH', 'UPI', 'CARD']);
  });

  it('pays the exact total, split to the paisa', () => {
    expect(tillPayments('224.20', 'CASH')).toEqual({ payments: [{ method: 'CASH', amount: 224.2 }], problem: null });
    expect(tillPayments('224.20', 'CASH', { method: 'UPI', amount: '100.10' }).payments).toEqual([
      { method: 'CASH', amount: 124.1 },
      { method: 'UPI', amount: 100.1 },
    ]);
    expect(tillPayments('224.20', 'CASH', { method: 'CASH', amount: '10' }).problem).toMatch(/two different/);
    expect(tillPayments('224.20', 'CASH', { method: 'UPI', amount: '224.20' }).problem).toMatch(/whole sale/);
    expect(tillPayments('224.20', 'CASH', { method: 'UPI', amount: '' }).problem).toMatch(/how much is paid by UPI/);
    expect(tillPayments('0', 'CASH').problem).toBe('Nothing to collect.');
  });

  it('works out the change from the cash received', () => {
    expect(changeDue(224.2, '500')).toBe(275.8);
    expect(changeDue(224.2, '224.20')).toBe(0);
    expect(changeDue(224.2, '200')).toBeNull();
    expect(changeDue(224.2, '')).toBeNull();
  });

  it('explains a plan without the point of sale', () => {
    expect(tillRefusal({ response: { data: { error: { code: 'PLAN_FEATURE_REQUIRED', message: 'x' } } } }, 'f')).toBe('The point of sale is part of the paid plans. Plans are bought on our website.');
    expect(tillRefusal({ response: { data: { message: 'Open a shift' } } }, 'f')).toBe('Open a shift');
    expect(tillRefusal(null, 'fallback')).toBe('fallback');
  });
});

describe('methodLabel', () => {
  it('names a payment method as people say it', () => {
    expect(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'HDFC Current'].map(methodLabel)).toEqual(['Cash', 'UPI', 'Card', 'Bank transfer', 'HDFC Current']);
  });
});
