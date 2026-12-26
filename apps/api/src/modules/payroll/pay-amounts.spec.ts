import { amountsOn, knownAt, pricedLines, type PricedEntry } from './pay-amounts';
import { entry, PARTS } from './pay-entries.testing';
import { parseDay } from './pay-lines';

const PERCENT = { unit: 'PERCENT' } as const;

/** What is paid on a day, for example "Basic pay 18000 MONTHLY". With `typedBefore`: as it was known then. */
const paidOn = (day: string, entries: PricedEntry[], typedBefore?: string) =>
  amountsOn(pricedLines(entries, typedBefore ? parseDay(typedBefore) : undefined), PARTS, parseDay(day)).map(({ part, amount, payType }) => `${part.name} ${amount} ${payType}`).sort();

it('the lines are those that count for some day', () => {
  const entries = [entry('basic', 18_000, '2026-01-01'), entry('basic', 210_000, '2026-11-16'), entry('basic', 21_000, '2026-11-16'), entry('travel', 500, '2026-11-01', { takenOut: '2026-11-02' })];
  expect(pricedLines(entries).map(({ amount, endReason }) => `${amount} ${endReason}`)).toEqual(['18000 REPLACED', '21000 null']);
});

describe('what is paid on a day', () => {
  it('is each line that counts then', () => {
    const union = entry('union', 100, '2026-01-01', { ends: ['2026-11-15', '2026-11-10'] });
    const entries = [entry('basic', 18_000, '2026-01-01'), union, entry('basic', 21_000, '2026-11-16'), entry('travel', 500, '2027-01-01')];
    expect(paidOn('2025-12-31', entries)).toEqual([]);
    expect(paidOn('2026-11-15', entries)).toEqual(['Basic pay 18000 MONTHLY', 'Union fee 100 MONTHLY']);
    expect(paidOn('2026-11-16', entries)).toEqual(['Basic pay 21000 MONTHLY']);
  });

  it('a percentage is of the other part on the same day', () => {
    const entries = [entry('basic', 18_000, '2026-01-01'), entry('rent', 40, '2026-01-01', PERCENT), entry('basic', 21_000, '2026-11-16')];
    expect(paidOn('2026-11-15', entries)).toEqual(['Basic pay 18000 MONTHLY', 'House rent 7200 MONTHLY']);
    expect(paidOn('2026-11-16', entries)).toEqual(['Basic pay 21000 MONTHLY', 'House rent 8400 MONTHLY']);
  });

  it('is not rounded', () => {
    expect(paidOn('2027-01-01', [entry('basic', 10_001, '2027-01-01'), entry('rent', 33.33, '2027-01-01', PERCENT)])).toContain('House rent 3333.3333 MONTHLY');
  });

  it('a percentage of a part that is paid by the hour is paid by the hour', () => {
    expect(paidOn('2027-01-01', [entry('rent', 40, '2027-01-01', PERCENT), entry('basic', 90, '2027-01-01', { payType: 'HOURLY' })])).toEqual(['Basic pay 90 HOURLY', 'House rent 36 HOURLY']);
  });

  it('a percentage is not paid on a day on which its other part is not', () => {
    const entries = [entry('basic', 18_000, '2026-01-01', { ends: ['2027-01-31', '2027-01-20'] }), entry('rent', 40, '2027-01-01', PERCENT), entry('basic', 20_000, '2027-02-10')];
    expect(paidOn('2027-01-31', entries)).toEqual(['Basic pay 18000 MONTHLY', 'House rent 7200 MONTHLY']);
    expect(paidOn('2027-02-01', entries)).toEqual([]);
    expect(paidOn('2027-02-10', entries)).toEqual(['Basic pay 20000 MONTHLY', 'House rent 8000 MONTHLY']);
  });

  it('an amount goes on until a percentage takes its place, and comes back when that was a mistake', () => {
    const [basic, amount] = [entry('basic', 20_000, '2026-01-01'), entry('rent', 7_200, '2026-01-01')];
    const percentage = (takenOut?: string) => entry('rent', 40, '2027-01-01', { ...PERCENT, on: '2026-12-20', takenOut });
    expect(['2026-12-31', '2027-01-01'].map((day) => paidOn(day, [basic, amount, percentage()])[1])).toEqual(['House rent 7200 MONTHLY', 'House rent 8000 MONTHLY']);
    expect(paidOn('2027-01-01', [basic, amount, percentage('2026-12-24')])).toEqual(['Basic pay 20000 MONTHLY', 'House rent 7200 MONTHLY']);
  });
});

it('the pay as it was known at a moment has nothing that was typed later on the same day', () => {
  const [first, second] = [entry('basic', 18_000, '2026-01-01', { on: '2026-12-05' }), entry('basic', 20_000, '2026-01-01', { on: '2026-12-05' })];
  const knownBy = (at: Date) => amountsOn(knownAt([first, second], at), PARTS, parseDay('2026-11-10')).map(({ amount }) => amount.toNumber());
  expect([new Date(first.createdAt.getTime() - 1), first.createdAt, second.createdAt].map(knownBy)).toEqual([[], [18_000], [20_000]]);
  const ended = entry('basic', 18_000, '2026-01-01', { ends: ['2026-10-31', '2026-12-10'] });
  expect([parseDay('2026-12-10'), parseDay('2026-12-11')].map((at) => amountsOn(knownAt([ended], at), PARTS, parseDay('2026-11-10')).length)).toEqual([1, 0]);
});

describe('the pay as it was known on a day', () => {
  const basic = entry('basic', 18_000, '2025-01-01');

  it('has nothing that was typed on that day or later', () => {
    const entries = [basic, entry('basic', 23_000, '2027-03-01', { on: '2027-04-20' })];
    expect(paidOn('2027-03-01', entries)).toEqual(['Basic pay 23000 MONTHLY']);
    expect(paidOn('2027-03-01', entries, '2027-04-21')).toEqual(['Basic pay 23000 MONTHLY']);
    expect(paidOn('2027-03-01', entries, '2027-04-20')).toEqual(['Basic pay 18000 MONTHLY']);
    expect(paidOn('2027-03-01', entries, '2025-01-01')).toEqual([]);
  });

  it('has no last day that was typed later', () => {
    const entries = [basic, entry('travel', 500, '2027-01-01', { ends: ['2027-02-28', '2027-04-20'] })];
    expect(paidOn('2027-03-01', entries)).toEqual(['Basic pay 18000 MONTHLY']);
    expect(paidOn('2027-03-01', entries, '2027-04-20')).toEqual(['Basic pay 18000 MONTHLY', 'Travel 500 MONTHLY']);
  });

  it('still has a mistake that was taken out later', () => {
    const entries = [basic, entry('basic', 25_000, '2027-03-01', { takenOut: '2027-04-20' })];
    expect(paidOn('2027-03-01', entries)).toEqual(['Basic pay 18000 MONTHLY']);
    expect(paidOn('2027-03-01', entries, '2027-04-20')).toEqual(['Basic pay 25000 MONTHLY']);
  });
});
