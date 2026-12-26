import { Prisma } from '@prisma/client';
import { parseDay } from '../pay-lines';
import { shopDaysOf, splitByDays, splitByParts, type ShopDays } from './shop-days';

const from = (day: string | null, shopId: string | null) => ({ validFrom: day ? parseDay(day) : null, shopId });
const span = (first: string, last: string) => ({ employed: { first: parseDay(first), last: parseDay(last) }, lastBefore: null });
const JANUARY = span('2027-01-01', '2027-01-31');

describe('the days in each shop', () => {
  it.each([
    ['one shop', [from(null, 'A')], JANUARY, [['A', 31]]],
    ['a move on the 19th', [from(null, 'A'), from('2027-01-19', 'B')], JANUARY, [['A', 18], ['B', 13]]],
    ['back again: the shop of the last day stands last', [from(null, 'A'), from('2027-01-11', 'B'), from('2027-01-21', 'A')], JANUARY, [['B', 10], ['A', 21]]],
    ['no shop: the default shop', [from(null, null)], JANUARY, [['D', 31]]],
    ['no shop, and then the default shop itself', [from(null, null), from('2027-01-11', 'D')], JANUARY, [['D', 31]]],
    ['joined on the 20th', [from(null, 'A')], span('2027-01-20', '2027-01-31'), [['A', 12]]],
    ['a move after the last day does not count', [from(null, 'A'), from('2027-01-12', 'B')], span('2027-01-01', '2027-01-11'), [['A', 11]]],
    ['pay for a month after the last day', [from(null, 'A'), from('2026-12-11', 'B'), from('2026-12-20', 'C')], { employed: null, lastBefore: parseDay('2026-12-15') }, [['B', 1]]],
    ['never worked here', [from(null, 'A')], { employed: null, lastBefore: null }, [['D', 1]]],
  ] as const)('%s', (_, homeShops, worked, days) => {
    expect(shopDaysOf([...homeShops], worked, 'D').map((one) => [one.shopId, one.days])).toEqual(days);
  });
});

describe('a split', () => {
  const D = (amount: string) => new Prisma.Decimal(amount);
  const byDays = (amount: string, ...days: number[]) => splitByDays(D(amount), days.map((count, i): ShopDays[number] => ({ shopId: `${i}`, days: count }))).map((one) => one.amount.toFixed(2));
  const byParts = (amount: string, ...parts: string[]) => splitByParts(D(amount), parts.map((part, i) => ({ componentId: `${i}`, amount: D(part) }))).map((one) => [one.componentId, one.amount.toFixed(2)]);

  it('by days cuts each share, and the last shop takes what is left', () => {
    // 700 / 31 = 22.580..., 1100 / 31 = 35.483...
    expect(byDays('100.00', 7, 11, 13)).toEqual(['22.58', '35.48', '41.94']);
    expect(byDays('-100.00', 7, 11, 13)).toEqual(['-22.58', '-35.48', '-41.94']);
    expect(byDays('0.01', 1, 1, 29)).toEqual(['0.00', '0.00', '0.01']);
    expect(byDays('999999999.99', 1, 30)).toEqual(['32258064.51', '967741935.48']);
  });

  it('by parts gives each its own when they are the whole amount', () => {
    expect(byParts('700.00', '1000', '-300')).toEqual([['0', '1000.00'], ['1', '-300.00']]);
    expect(byParts('600.00', '700', '-100')).toEqual([['0', '700.00'], ['1', '-100.00']]);
    expect(byParts('300.00', '700', '-100')).toEqual([['0', '350.00'], ['1', '-50.00']]);
    // More digits than a decimal keeps on the way.
    expect(byParts('999999999.99', '999999999.98', '0.01')).toEqual([['0', '999999999.98'], ['1', '0.01']]);
  });

  it('without parts, or with parts that are nothing together, stays in one piece', () => {
    expect(byParts('300.00')).toEqual([[null, '300.00']]);
    expect(byParts('300.00', '100', '-100')).toEqual([[null, '300.00']]);
  });

  it('refuses what cannot be split', () => {
    expect(() => byDays('1.00', 0)).toThrow('Nothing to split');
    expect(() => byDays('1.005', 1)).toThrow('two decimals');
  });
});
