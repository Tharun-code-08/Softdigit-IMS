import { describe, expect, it } from 'vitest';
import { HOME_WORDS, MONEY_WORDS, TILL_WORDS, TODAY_WORDS } from './home-words';

describe('the words of the Homes', () => {
  it('greet by the hour of the company', () => {
    expect([0, 11, 12, 16, 17, 23].map(HOME_WORDS.greeting)).toEqual(['Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening']);
  });

  it('count one as one', () => {
    expect([TODAY_WORDS.bills(1), TODAY_WORDS.orders(2), TILL_WORDS.openSince('09:10', 1), MONEY_WORDS.overdue(0)]).toEqual(['1 bill', '2 purchase orders', 'Shift open since 09:10 · 1 sale', 'Overdue · 0 bills']);
  });

  it('say of a card all that stands on it, and then what it opens', () => {
    expect(MONEY_WORDS.spoken(['To receive: ₹500.00', '2 open bills'], 'customer bills')).toBe('To receive: ₹500.00. 2 open bills. Open customer bills');
  });
});
