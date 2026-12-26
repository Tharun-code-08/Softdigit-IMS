import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { pricedLines, type PricedEntry } from '../pay-amounts';
import { entry, PARTS } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { countedMonth, statutoryWages, wholeMonth, withoutKind } from './wages';

const HOURLY = { payType: 'HOURLY' } as const;
const day = '2027-01-01';

describe('the wages that count for PF and ESI', () => {
  it.each([
    [20_000, 40_000, 30_000], [21_500, 0, 21_500], [18_000, 8_000, 18_000], [20_000, 30_000, 25_000], [18_000, 6_000, 18_000], [20_000, 20_000, 20_000],
    [15_000, 6_000, 15_000], [10_000, 12_000, 11_000], [25_000, 25_000, 25_000], [30_000, 30_000, 30_000], [13_066.67, 7_466.67, 13_066.67],
  ])('%s in full and %s in allowances are %s', (full, allowance, wages) => {
    expect(statutoryWages(new Prisma.Decimal(full), new Prisma.Decimal(allowance), 50)).toEqual(new Prisma.Decimal(wages));
  });
});

describe('a full month of the pay on a day', () => {
  /** Its pay and the wages in it, for example "22000 14000", or why nobody can say. */
  const month = (on: string, ...entries: PricedEntry[]) => {
    const full = wholeMonth(pricedLines(entries), PARTS, PAY_LAW, parseDay(on));
    return typeof full === 'string' ? full : `${full.pay} ${full.wages}`;
  };

  it('is all earnings, and the wages only those that count', () => {
    expect(month(day, entry('basic', 14_000, day), entry('rent', 6_000, day), entry('travel', 2_000, day))).toBe('22000 14000');
    // A refunded bill is pay, but plays no part in the half of all pay.
    expect(month(day, entry('basic', 20_000, day), entry('rent', 40_000, day), entry('bills', 16_000, day))).toBe('76000 30000');
  });

  it('has 208 hours for somebody who is paid by the hour', () => {
    expect(month(day, entry('basic', 90, day, HOURLY))).toBe('18720 18720');
    expect(month(day, entry('basic', 110, day, HOURLY))).toBe('22880 22880');
    expect(month(day, entry('basic', 90, day, HOURLY), entry('rent', 40, day, { unit: 'PERCENT' }))).toBe('26208 18720');
    expect(month(day, entry('basic', 90, day, HOURLY), entry('travel', 1_000, day))).toBe('19720 18720');
  });

  it('is no pay without an earning, and an earning of 0 is one', () => {
    expect(month('2026-12-31', entry('basic', 18_000, day))).toBe('NO_PAY');
    expect(month(day, entry('union', 100, day))).toBe('NO_PAY');
    expect(month(day, entry('basic', 0, day))).toBe('0 0');
    // A percentage goes on, and the part it is of has ended.
    expect(month('2027-02-01', entry('basic', 18_000, day, { ends: ['2027-01-31', '2027-01-20'] }), entry('rent', 40, day, { unit: 'PERCENT' }))).toBe('NO_PAY');
  });

  it('has no deductions', () => expect(month(day, entry('basic', 18_000, day), entry('union', 100, day))).toBe('18000 18000'));

  it('is not known while an earning has no kind', () => {
    const entries = [entry('basic', 14_000, day), entry('special', 2_000, '2027-02-01'), entry('union', 100, day)];
    expect([month('2027-01-31', ...entries), month('2027-02-01', ...entries)]).toEqual(['14000 14000', 'NO_KIND']);
    const names = (on: string) => withoutKind(pricedLines(entries), PARTS, parseDay(on)).map(({ name }) => name);
    expect([names('2027-01-31'), names('2027-02-01')]).toEqual([[], ['Special pay']]);
  });

  it('has no wages before the law says what counts', () => {
    const entries = [entry('basic', 18_000, '2025-01-01')];
    expect([month('2025-11-20', ...entries), month('2025-11-21', ...entries)]).toEqual(['18000 null', '18000 18000']);
  });

  it('counts allowances above the share that the law allows on that day', () => {
    const law = [...PAY_LAW, { state: '', key: 'WAGES_ALLOWANCES', validFrom: parseDay('2027-02-01'), value: { percent: 40 } }];
    const lines = pricedLines([entry('basic', 20_000, day), entry('rent', 20_000, day)]);
    const full = (wages: number) => ({ pay: new Prisma.Decimal(40_000), wages: new Prisma.Decimal(wages), hours: null });
    expect(['2027-01-31', '2027-02-01'].map((on) => wholeMonth(lines, PARTS, law, parseDay(on)))).toEqual([full(20_000), full(24_000)]);
  });
});

it('the pay that an advance goes by is that of a whole month, without what never counts', () => {
  const counted = (...entries: PricedEntry[]) => countedMonth(pricedLines(entries), PARTS, parseDay(day))?.toNumber() ?? null;
  expect(counted(entry('basic', 14_000, day), entry('travel', 6_000, day), entry('bills', 500, day))).toBe(20_000);
  // 208 hours.
  expect(counted(entry('basic', 90, day, HOURLY))).toBe(18_720);
  expect([counted(), counted(entry('basic', 14_000, day), entry('special', 500, day))]).toEqual([null, null]);
});
