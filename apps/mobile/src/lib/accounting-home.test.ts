import { describe, expect, it } from 'vitest';
import { countText, isEmpty, isNegative, lateText, overdueRoute, showBooksSetupNote, tileRoute, toOverview } from './accounting-home';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const books = { cashAndBank: '1000.00', incomeMonthToDate: '500.00', expenseMonthToDate: '700.00', profitMonthToDate: '-200.00' };

describe('Accounting home on the phone (mobile 2.1, M2)', () => {
  it('reads the overview, with missing parts as empty', () => {
    expect(toOverview({ asOf: '2026-11-29', books })).toEqual({ asOf: '2026-11-29', receivables: null, payables: null, books, stockValue: null });
    expect(toOverview(null)).toEqual({ asOf: '', receivables: null, payables: null, books: null, stockValue: null });
    expect(toOverview({ stockValue: '52000.50' }).stockValue).toBe('52000.50');
  });

  it('says counts and lateness in plain words', () => {
    expect(countText(1, 'bill')).toBe('1 bill');
    expect(countText(3, 'bill')).toBe('3 bills');
    expect(lateText(1)).toBe('1 day late');
    expect(lateText(12)).toBe('12 days late');
    expect(lateText(0)).toBe('due today');
  });

  it('marks a loss', () => {
    expect(isNegative(books.profitMonthToDate)).toBe(true);
    expect(isNegative('0.00')).toBe(false);
  });

  it('“To receive” opens customer bills; “To pay”, supplier bills', () => {
    expect(tileRoute('receive')).toBe('/accounting/bills');
    expect(tileRoute('pay')).toBe('/accounting/bills?side=supplier');
    expect(overdueRoute('receive', { id: ID })).toBe(`/invoices/${ID}`);
    expect(overdueRoute('pay', { id: ID })).toBe(`/supplier-bills/${ID}`);
    expect(overdueRoute('receive', { id: '../x' })).toBeNull();
    expect(overdueRoute('pay', { id: '../x' })).toBeNull();
  });

  it('asks owners and admins to set up the books, and no one else', () => {
    expect(showBooksSetupNote(null, true, 'OWNER')).toBe(true);
    expect(showBooksSetupNote(null, true, 'ADMIN')).toBe(true);
    expect(showBooksSetupNote(null, true, 'ACCOUNTANT')).toBe(false);
    expect(showBooksSetupNote(null, false, 'OWNER')).toBe(false);
    expect(showBooksSetupNote(books, true, 'OWNER')).toBe(false);
  });

  it('knows when there is nothing to show', () => {
    expect(isEmpty(toOverview({}))).toBe(true);
    expect(isEmpty(toOverview({ books }))).toBe(false);
    // Somebody who sees reports and no money, in a shop without goods yet.
    expect(isEmpty(toOverview({ stockValue: '0.00' }))).toBe(false);
  });
});
