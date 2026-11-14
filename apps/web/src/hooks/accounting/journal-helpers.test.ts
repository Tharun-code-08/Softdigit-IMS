import { describe, expect, it } from 'vitest';
import { accountNeedsShop, accountParty, formatAmount, lineTotals } from './use-journal-entries';

describe('journal helpers', () => {
  it('totals lines in paise, so 0.10 + 0.20 balances against 0.30', () => {
    expect(lineTotals([{ debit: '0.1' }, { debit: '0.2' }, { credit: '0.3' }])).toEqual({ debit: 0.3, credit: 0.3, difference: 0, balanced: true });
    expect(lineTotals([{ debit: 100 }, { credit: 90 }])).toMatchObject({ difference: 10, balanced: false });
    // Nothing entered is not "balanced".
    expect(lineTotals([{}, {}]).balanced).toBe(false);
  });

  it('asks for a shop on income, expense, stock, receivable, payable and tax lines only', () => {
    expect(accountNeedsShop({ rootType: 'EXPENSE', accountType: null })).toBe(true);
    expect(accountNeedsShop({ rootType: 'INCOME', accountType: null })).toBe(true);
    expect(accountNeedsShop({ rootType: 'ASSET', accountType: 'STOCK' })).toBe(true);
    expect(accountNeedsShop({ rootType: 'LIABILITY', accountType: 'TAX' })).toBe(true);
    expect(accountNeedsShop({ rootType: 'ASSET', accountType: 'CASH' })).toBe(false);
    expect(accountNeedsShop({ rootType: 'EQUITY', accountType: null })).toBe(false);
    expect(accountNeedsShop(undefined)).toBe(false);
  });

  it('names a customer on receivables and a supplier on payables', () => {
    expect(accountParty({ accountType: 'RECEIVABLE' })).toBe('CUSTOMER');
    expect(accountParty({ accountType: 'PAYABLE' })).toBe('SUPPLIER');
    expect(accountParty({ accountType: 'BANK' })).toBeNull();
  });

  it('formats money in Indian grouping with paise', () => {
    expect(formatAmount('123456')).toBe('1,23,456.00');
    expect(formatAmount('0.5')).toBe('0.50');
    expect(formatAmount('0.00', true)).toBe('');
    expect(formatAmount('0.00')).toBe('0.00');
  });
});
