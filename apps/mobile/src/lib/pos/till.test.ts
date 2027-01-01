import { describe, expect, it } from 'vitest';
import { addToCart, cartExpired, cashMethodNames, cashTaken, changeDue, emptySale, isGuestHouse, methodLabel, putBackSale, tillLines, tillMethods, tillPayments, tillRefusal, tillShop, withHeldSale, withReferences, type TillDraft } from './till';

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

describe('cash, references and the cart', () => {
  const cash = cashMethodNames([{ name: 'Petty cash', type: 'CASH' }, { name: 'HDFC', type: 'BANK' }]);
  const split = [{ method: 'PETTY CASH', amount: 500 }, { method: 'UPI', amount: 300 }];

  it('adds the pieces of a scanned pack', () => {
    expect(addToCart(addToCart([], product, 12), product, 12)[0].quantity).toBe('24');
  });

  it('counts CASH and the cash-type modes as cash', () => {
    expect([...cash]).toEqual(['CASH', 'PETTY CASH']);
    expect([...cashMethodNames(undefined)]).toEqual(['CASH']);
  });

  it('puts what was handed over against the whole bill, with the change', () => {
    expect(cashTaken('800', split, cash, '600')).toEqual({ cashPart: 500, change: 100, amountReceived: 900, problem: null });
    expect(cashTaken('224.20', [{ method: 'CASH', amount: 224.2 }], cash, '500')).toEqual({ cashPart: 224.2, change: 275.8, amountReceived: 500, problem: null });
    expect(cashTaken('800', split, cash, '')).toEqual({ cashPart: 500, change: null, amountReceived: null, problem: null });
    expect(cashTaken('800', split, cash, '499').problem).toMatch(/less than the 500.00/);
    expect(cashTaken('800', split, cash, 'x').problem).toMatch(/as a number/);
    expect(cashTaken('300', [{ method: 'UPI', amount: 300 }], cash, '900')).toEqual({ cashPart: 0, change: null, amountReceived: null, problem: null });
  });

  it('keeps a reference on the methods that are not cash', () => {
    expect(withReferences(split, { UPI: ' 4471 ', 'PETTY CASH': '9' }, cash)).toEqual([split[0], { method: 'UPI', amount: 300, reference: '4471' }]);
  });

  it('drops a sale nobody has touched for a week', () => {
    const now = 10 * 24 * 60 * 60 * 1000;
    expect(cartExpired(undefined, now)).toBe(false);
    expect(cartExpired(now - 1000, now)).toBe(false);
    expect(cartExpired(0, now)).toBe(true);
  });

  it('knows a guest house from the settings', () => {
    expect(isGuestHouse({ businessTemplate: 'guest-house' })).toBe(true);
    expect(isGuestHouse({ businessTemplate: null })).toBe(false);
    expect(isGuestHouse(undefined)).toBe(false);
  });
});

describe('a set-aside sale put back', () => {
  const sold: TillDraft = { shopId: 's', tillId: 't', customer: null, walkIn: true, walkInName: '', walkInPhone: '', cart: [{ productId: 'p', label: 'P', uom: 'PCS', quantity: '1', discount: '' }], method: 'CASH', split: null, received: '', references: {}, editedAt: 1, key: 'old', unconfirmed: true };

  it('keeps the key it was sent with, or takes none', () => {
    expect(putBackSale(sold, 'k-1', 500)).toMatchObject({ key: 'k-1', editedAt: 500, cart: sold.cart });
    expect(putBackSale(sold, undefined, 500).key).toBeUndefined();
    expect(putBackSale(sold, 'k-1', 500).unconfirmed).toBeUndefined();
  });

  it('knows a free till', () => {
    expect(emptySale(sold)).toBe(false);
    expect(emptySale({ ...sold, cart: [] })).toBe(true);
    expect(emptySale({ ...sold, cart: [], walkInName: 'Ravi' })).toBe(false);
  });
});

describe('the shop of the till', () => {
  const shops = [{ id: 'main' }, { id: 'town' }];

  it('stays that of the cart, whichever shop the person works in by now', () => {
    expect(tillShop('town', shops, 'main')).toBe('town');
  });

  it('is the one they work in for an empty cart, or where the other is no longer theirs, and else the first', () => {
    expect([tillShop('', shops, 'town'), tillShop('closed', shops, 'town'), tillShop('', shops, '')]).toEqual(['town', 'town', 'main']);
  });

  it('is not guessed while no shop is known', () => {
    expect([tillShop('', [], 'main'), tillShop('town', [], 'main')]).toEqual(['', 'town']);
  });
});

describe('the cart while a sale is held', () => {
  const held: TillDraft = { shopId: 's1', tillId: 't1', customer: null, walkIn: false, walkInName: '', walkInPhone: '', cart: addToCart([], product), method: 'CASH', split: null, received: '', references: { UPI: 'R1' } };
  const empty: TillDraft = { ...held, cart: [], references: {} };

  it('comes back from the sale when the phone no longer has it, under the same key', () => {
    expect(withHeldSale(empty, held, 'k1', 5_000)).toEqual({ ...held, key: 'k1', editedAt: 5_000 });
  });

  it('is left alone when it is there', () => {
    const cart = { ...held, received: '500' };
    expect(withHeldSale(cart, held, 'k1')).toBe(cart);
  });
});
