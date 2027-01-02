import { Prisma } from '@prisma/client';
import { billsNumbered, matchPayment, referenceKey, withoutLongNumbers, type Payable } from './payment-match';

const D = (value: number) => new Prisma.Decimal(value);
const bill = (number: string, open: number, over: Partial<Payable> = {}): Payable => ({ id: number, numbers: [number], open: D(open), foreign: false, ...over });
const ids = (bills: Payable[]) => bills.map(({ id }) => id);

describe('the bill a number means', () => {
  const bills = [bill('INV-0042', 10), bill('INV-0142', 10), bill('SB-7', 10, { numbers: ['SB-7', 'KT/42/26'] })];

  it('is the same number, or the same figure with other zeros, never one that only contains it', () => {
    expect(ids(billsNumbered(bills, 'inv-0042'))).toEqual(['INV-0042']);
    expect(ids(billsNumbered(bills, '42'))).toEqual(['INV-0042']);
    expect(ids(billsNumbered(bills, 'KT/42/26'))).toEqual(['SB-7']);
    expect(ids(billsNumbered(bills, 'INV-4'))).toEqual([]);
  });

  it('gives all of them when two shops have one number', () => {
    expect(billsNumbered([bill('INV-1', 5, { id: 'here' }), bill('INV-1', 0, { id: 'there' })], 'INV-1').map(({ id }) => id)).toEqual(['here', 'there']);
  });
});

describe('the bill a payment is for, when no number was given', () => {
  it('is the one with exactly that amount open, credits taken off', () => {
    // ₹1,000 with ₹200 credited has ₹800 open: a payment of ₹1,000 is not for it.
    const bills = [bill('INV-1', 800), bill('INV-2', 1000)];
    expect(matchPayment(bills, D(800))).toEqual({ bill: bills[0] });
    expect(matchPayment(bills, D(1000))).toEqual({ bill: bills[1] });
  });

  it('is the only one that is open, also for a part of it', () => {
    const bills = [bill('INV-1', 0), bill('INV-2', 1000)];
    expect(matchPayment(bills, D(300))).toEqual({ bill: bills[1] });
    expect(matchPayment(bills)).toEqual({ bill: bills[1] });
  });

  it('is asked when two fit, and when the amount fits none exactly, those it fits on first', () => {
    const twice = [bill('INV-1', 500), bill('INV-2', 500), bill('INV-3', 900)];
    expect(matchPayment(twice, D(500))).toEqual({ ask: 'which', bills: [twice[0], twice[1]] });
    const unsure = matchPayment([bill('INV-1', 100), bill('INV-2', 900), bill('INV-3', 700)], D(300));
    expect('ask' in unsure && [unsure.ask, ids(unsure.bills)]).toEqual(['which', ['INV-2', 'INV-3', 'INV-1']]);
  });

  it('is none when it is more than any one bill has open, and when nothing is open', () => {
    expect(matchPayment([bill('INV-1', 100), bill('INV-2', 200)], D(300))).toMatchObject({ ask: 'too-much' });
    expect(matchPayment([bill('INV-1', 100)], D(300))).toMatchObject({ ask: 'too-much' });
    expect(matchPayment([bill('INV-1', 0)], D(300))).toEqual({ ask: 'nothing-open', bills: [] });
  });

  it('never holds an amount against a bill in another currency', () => {
    const dollars = bill('INV-1', 500, { foreign: true });
    expect(matchPayment([dollars], D(500))).toEqual({ ask: 'which', bills: [dollars] });
    const rupees = bill('INV-2', 500);
    expect(matchPayment([dollars, rupees], D(500))).toEqual({ bill: rupees });
  });
});

describe('what is kept of a reference', () => {
  it.each(['4111111111111111', '4111 1111 1111 1111', '4111-1111-1111-1111', '3782 822463 10005', '3056 930902 5904', '1234567890123'])('is not %s, which can be a card', (number) => {
    expect(withoutLongNumbers(`paid with ${number}, thanks`)).toBe('paid with , thanks');
  });

  it.each(['431256789012', '4312 5678 9012', 'HDFCN52024010112345678', '000123', '431256789012 12-12-2026'])('is %s, which is a transaction or a cheque', (number) => {
    expect(withoutLongNumbers(number)).toBe(number);
  });

  it('is compared without its spaces and the words before it', () => {
    expect([referenceKey('UTR: 4312 5678 9012'), referenceKey('431256789012'), referenceKey('UPI Ref No 4312')]).toEqual(['431256789012', '431256789012', '4312']);
    expect([referenceKey('cash'), referenceKey('No 12'), referenceKey(''), referenceKey(null)]).toEqual([null, null, null, null]);
  });
});
