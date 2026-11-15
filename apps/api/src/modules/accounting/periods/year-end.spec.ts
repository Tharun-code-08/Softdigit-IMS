import { closingLines, nextFiscalYearDue } from './year-end';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('year-end closing', () => {
  it('turns income and expense balances to nothing and moves the profit to the closing account', () => {
    const { lines, netProfit } = closingLines(
      [
        // Service income at two shops (credit balances), rent at one (a debit balance), and an account that nets out.
        { accountId: 'income', shopId: 'shop-a', costCenterId: 'cc-a', debit: '0', credit: '10000' },
        { accountId: 'income', shopId: 'shop-b', costCenterId: 'cc-b', debit: '500', credit: '3000' },
        { accountId: 'rent', shopId: 'shop-a', costCenterId: 'cc-a', debit: '4000.50', credit: '0' },
        { accountId: 'misc', shopId: 'shop-a', costCenterId: null, debit: '100', credit: '100' },
      ],
      'retained',
    );
    expect(netProfit.toFixed(2)).toBe('8499.50');
    expect(lines.map((l) => [l.accountId, l.shopId, l.costCenterId, l.debit.toFixed(2), l.credit.toFixed(2)])).toEqual([
      ['income', 'shop-a', 'cc-a', '10000.00', '0.00'],
      ['income', 'shop-b', 'cc-b', '2500.00', '0.00'],
      ['rent', 'shop-a', 'cc-a', '0.00', '4000.50'],
      ['retained', null, null, '0.00', '8499.50'],
    ]);
  });

  it('debits the closing account with a loss, and has nothing to post when everything nets out', () => {
    const loss = closingLines([{ accountId: 'rent', shopId: 'shop-a', costCenterId: null, debit: '700', credit: '0' }], 'retained');
    expect(loss.netProfit.toFixed(2)).toBe('-700.00');
    expect(loss.lines.at(-1)).toMatchObject({ accountId: 'retained', shopId: null });
    expect(loss.lines.at(-1)!.debit.toFixed(2)).toBe('700.00');
    expect(closingLines([{ accountId: 'misc', shopId: 's', costCenterId: null, debit: '5', credit: '5' }], 'retained')).toEqual({ lines: [], netProfit: expect.anything() });
    expect(closingLines([], 'retained').netProfit.isZero()).toBe(true);
  });

  it('wants the next fiscal year within 60 days of the current one ending', () => {
    expect(nextFiscalYearDue(day('2027-03-31'), day('2026-11-15'))).toBe(false);
    expect(nextFiscalYearDue(day('2027-03-31'), day('2027-01-30'))).toBe(true);
    expect(nextFiscalYearDue(day('2027-03-31'), day('2027-01-29'))).toBe(false);
    expect(nextFiscalYearDue(day('2027-03-31'), day('2027-04-02'))).toBe(true);
  });
});
