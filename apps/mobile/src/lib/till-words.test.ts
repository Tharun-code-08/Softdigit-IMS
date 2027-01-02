import { describe, expect, it } from 'vitest';
import { HELD_SALE_WORDS, RECEIPT_WORDS, TILL_WORDS } from './till-words';

describe('the words of the till', () => {
  it('counts one sale as one', () => {
    expect([1, 2].map((sales) => TILL_WORDS.shiftOpen('₹500.00', sales))).toEqual(['Shift open · cash at the start ₹500.00 · 1 sale', 'Shift open · cash at the start ₹500.00 · 2 sales']);
  });

  it('asks with every way of paying, and with the change only when there is some', () => {
    const parts = [TILL_WORDS.askPart('₹300.00', 'Cash'), TILL_WORDS.askPart('₹200.00', 'UPI')];
    expect(TILL_WORDS.askText(parts, null)).toBe('₹300.00 by Cash and ₹200.00 by UPI.');
    expect(TILL_WORDS.askText(parts.slice(0, 1), '₹50.00')).toBe('₹300.00 by Cash. Change: ₹50.00.');
    expect([TILL_WORDS.saved(null), TILL_WORDS.saved('₹50.00')]).toEqual(['Sale saved', 'Sale saved. Change ₹50.00']);
  });

  it('names what is short, and the till where it has a name', () => {
    expect(TILL_WORDS.tooLittle([{ code: 'RICE1', left: 2 }, { code: 'DAL2', left: 0 }])).toBe('Not enough stock: RICE1 (2 left), DAL2 (0 left).');
    expect([TILL_WORDS.shiftFirst('Counter 1'), TILL_WORDS.shiftFirst(undefined)]).toEqual(['Open a shift on Counter 1 before selling.', 'Open a shift on this till before selling.']);
    expect([TILL_WORDS.charge('₹500.00'), TILL_WORDS.charge(null)]).toEqual(['Charge ₹500.00', 'Charge']);
    expect(TILL_WORDS.quantityOf('Basmati rice', 'KG')).toBe('Quantity for Basmati rice, in KG');
  });

  it('says that a sale is done before its number is known', () => {
    expect([RECEIPT_WORDS.sold('INV-1'), RECEIPT_WORDS.sold(undefined), RECEIPT_WORDS.bill('INV-1'), RECEIPT_WORDS.bill(undefined)]).toEqual(['Sale INV-1 complete', 'Sale complete', 'Bill INV-1', 'Bill']);
    expect(HELD_SALE_WORDS.refused('The shift is closed.')).toBe('Not sold, and nothing was recorded. The shift is closed.');
  });
});
