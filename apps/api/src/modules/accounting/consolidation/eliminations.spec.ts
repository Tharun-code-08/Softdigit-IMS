import { Prisma } from '@prisma/client';
import { matchPairs, negateTotals, netBalance, pairKey, type CompanyRemovals } from './eliminations';

const D = (v: number) => new Prisma.Decimal(v);
const co = (id: string) => ({ companyId: id, code: `CO-${id.toUpperCase()}`, name: id });
const removals = (byCounterparty: Record<string, number>): CompanyRemovals => ({ byAccount: new Map(), byCounterparty: new Map(Object.entries(byCounterparty).map(([k, v]) => [k, D(v)])) });

describe('eliminations', () => {
  it('turns both sides, so adding takes the amounts out', () => {
    const turned = negateTotals(new Map([['debtors', { debit: D(1000), credit: D(200) }]]));
    expect(turned.get('debtors')).toEqual({ debit: D(-1000), credit: D(-200) });
  });

  it('nets everything taken out: zero when the companies agree', () => {
    expect(netBalance(new Map([['debtors', { debit: D(1000), credit: D(0) }], ['creditors', { debit: D(0), credit: D(1000) }]])).toFixed(2)).toBe('0.00');
    expect(netBalance(new Map([['debtors', { debit: D(1000), credit: D(0) }], ['creditors', { debit: D(300), credit: D(1000) }]])).toFixed(2)).toBe('300.00');
  });

  it('pairs companies with a link either way, the second turned so the two should agree', () => {
    const rows = matchPairs(
      [co('a'), co('b'), co('c')],
      new Map([
        ['a', removals({ b: 1000 })],
        ['b', removals({ a: -700 })],
      ]),
      new Set([pairKey('b', 'a')]),
    );
    expect(rows).toEqual([{ a: co('a'), b: co('b'), aShows: '1000.00', bShows: '700.00', difference: '300.00' }]);
  });

  it('lists a linked pair with nothing between them yet, and leaves out pairs with no link', () => {
    expect(matchPairs([co('a'), co('b'), co('c')], new Map(), new Set([pairKey('a', 'c')]))).toEqual([
      { a: co('a'), b: co('c'), aShows: '0.00', bShows: '0.00', difference: '0.00' },
    ]);
  });

  it('keys a pair the same whichever way round', () => {
    expect(pairKey('x', 'y')).toBe(pairKey('y', 'x'));
  });
});
