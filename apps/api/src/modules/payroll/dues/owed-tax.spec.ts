import { Prisma } from '@prisma/client';
import { parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import { dueCut, eachOnce } from './owed-tax';

/** The tax of October 2026 to March 2027, which is taken from the pay of January. */
const cutWith = (months: Record<string, boolean>, { joined = '2024-03-04', left, first = '2026-10', by = {}, extra = [] }: { joined?: string; left?: string; first?: string; /** The run of a later month that pays one. */ by?: Record<string, string>; /** Months with pay in an extra run. */ extra?: string[] } = {}) => {
  const paid = [
    ...extra.map((month) => ({ month: monthStart(month), run: monthStart(month), isExtra: true, hasPay: true })),
    ...Object.entries(months).map(([month, hasPay]) => ({ month: monthStart(month), run: monthStart(by[month] ?? month), isExtra: false, hasPay })),
  ];
  const cut = dueCut({ joiningDate: parseDay(joined), exitDate: left ? parseDay(left) : null }, paid, monthStart('2027-01'), monthStart(first));
  return cut && [monthText(cut.month), cut.isLate];
};

describe('the month whose pay the tax has to come from', () => {
  it('is the month of the cut, also when somebody has moved it, and nothing is owed before', () => {
    expect(cutWith({ '2026-12': true, '2027-01': true, '2027-02': true })).toEqual(['2027-01', false]);
    expect(cutWith({ '2026-11': true, '2026-12': true })).toBeNull();
  });

  it('is the first month with pay after it for somebody who had none then', () => {
    expect(cutWith({ '2026-12': true, '2027-01': false })).toBeNull();
    expect(cutWith({ '2026-12': true, '2027-01': false, '2027-03': true, '2027-02': false })).toEqual(['2027-03', true]);
    expect(cutWith({ '2027-02': true }, { joined: '2027-02-08' })).toEqual(['2027-02', true]);
  });

  it('came late when a later run paid the month of the cut', () => {
    expect(cutWith({ '2026-12': true, '2027-01': true, '2027-02': true }, { by: { '2027-01': '2027-02' } })).toEqual(['2027-02', true]);
    // December came late, January did not.
    expect(cutWith({ '2026-12': true, '2027-01': true }, { by: { '2026-12': '2027-01' } })).toEqual(['2027-01', false]);
  });

  it('is the last pay of somebody who leaves before it', () => {
    expect(cutWith({ '2026-10': true, '2026-11': true }, { left: '2026-11-20' })).toEqual(['2026-11', false]);
    expect(cutWith({ '2026-10': true }, { left: '2026-11-20' })).toBeNull();
  });

  it('is the month of the last day when that had no pay, by the usual day, because none can follow', () => {
    expect(cutWith({ '2026-12': true, '2027-01': false }, { left: '2027-01-31' })).toEqual(['2027-01', false]);
    expect(cutWith({ '2026-10': true, '2026-11': false }, { left: '2026-11-20' })).toEqual(['2026-11', false]);
    expect(cutWith({ '2027-01': false, '2027-02': false, '2027-03': false }, { left: '2027-03-10' })).toEqual(['2027-03', false]);
    // The month of the last day is not approved yet.
    expect(cutWith({ '2027-01': false }, { left: '2027-02-10' })).toBeNull();
    // Final pay in another run of that month.
    expect(cutWith({ '2027-01': false, '2027-02': true }, { left: '2027-02-10' })).toEqual(['2027-02', true]);
  });

  it('is not that of an extra run, which leaves the tax to the monthly or the leaver run', () => {
    expect(cutWith({ '2026-12': true }, { extra: ['2027-01'] })).toBeNull();
    expect(cutWith({ '2026-10': true }, { left: '2026-11-20', extra: ['2026-11'] })).toBeNull();
    expect(cutWith({ '2026-12': true, '2027-01': true }, { extra: ['2027-01'] })).toEqual(['2027-01', false]);
    // No other pay in January, so it comes late, with that of February.
    expect(cutWith({ '2027-01': false, '2027-02': true }, { extra: ['2027-01'] })).toEqual(['2027-02', true]);
  });

  it('is not called late when only the payroll of before knows whether there was pay', () => {
    expect(cutWith({ '2027-02': true }, { first: '2027-02' })).toEqual(['2027-02', false]);
    expect(cutWith({ '2027-02': true }, { first: '2027-02', joined: '2027-02-08' })).toEqual(['2027-02', true]);
  });
});

it('what was taken counts each month once, also between the first month that is read and the first half-year', () => {
  const took = (month: string, tax: number, isDraft = false) => ({ month: monthStart(month), tax: new Prisma.Decimal(tax), taxBefore: new Prisma.Decimal(0), ptIncome: new Prisma.Decimal(0), taxablePay: new Prisma.Decimal(0), isDraft });
  // Read from June 2027. August is in both lists, and 1,250 of the 2,500 of the year are left.
  const all = eachOnce([took('2027-04', 0), took('2027-05', 690, true), took('2027-08', 1_250)], [took('2027-08', 1_250)], monthStart('2027-06'));
  expect(all.map(({ month, tax }) => [monthText(month), tax.toNumber()])).toEqual([['2027-04', 0], ['2027-08', 1_250]]);
});
