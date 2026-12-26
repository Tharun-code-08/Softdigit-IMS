import { Prisma } from '@prisma/client';
import { january, PARTS, personWith } from '../month/month.testing';
import { payMonth } from '../month-pay';
import { pricedLines } from '../pay-amounts';
import { entry } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { expectedYearPay, fullTaxablePay } from './tax-year-pay';

const D = (amount: number | string) => new Prisma.Decimal(amount);
const totals = (pay: number) => ({ firstMonth: monthStart('2027-01'), pay: D(pay), payWithoutBonus: D(pay), lastYearPay: null, ptFirstHalf: null, ptSecondHalf: null });
/** With as much in every month as before the first one. */
const expected = (amount: number | string, month = january, more: Parameters<typeof personWith>[2] = {}, now: number | string = amount) =>
  expectedYearPay(personWith([], [], { totals: totals(Number(amount) * 9), ...more }), monthStart('2027-01'), month, D(now), D(amount)).toNumber();

describe('the expected pay of a tax year', () => {
  it('is what was paid before, this month, and a whole month for each of the others, also an earlier draft', () => {
    expect(expected(110_000)).toBe(1_320_000);
    expect(expected(110_000, payMonth(2027, 2))).toBe(1_320_000);
    expect(expected(106_250)).toBe(1_275_000);
  });

  it('takes what the finished payslips say', () => {
    const finishedTax = [{ month: monthStart('2027-01'), ptIncome: D(0), taxablePay: D(50_000), tax: D(0), taxBefore: D(0) }];
    expect(expected(110_000, payMonth(2027, 2), { finishedTax })).toBe(1_260_000);
    // That of this month itself is this month.
    expect(expected(110_000, january, { finishedTax })).toBe(1_320_000);
  });

  it('counts a whole month where the pay is not told', () => {
    const finishedTax = [{ month: monthStart('2027-01'), ptIncome: D(50_000), taxablePay: D(50_000), tax: D(1_250), taxBefore: D(0), ofOwner: true }];
    expect(expected(110_000, payMonth(2027, 2), { finishedTax })).toBe(1_320_000);
  });

  it('ends with the last month here, and with the last one that is paid here', () => {
    expect(expected(110_000, january, { exitDate: parseDay('2027-01-31') })).toBe(1_100_000);
    expect(expected(110_000, january, { notPaidFrom: monthStart('2027-02') })).toBe(1_100_000);
  });

  it('starts anew in April', () => {
    expect(expected(110_000, payMonth(2027, 4))).toBe(1_320_000);
    expect(expected(110_000, payMonth(2027, 4), {}, 10_000)).toBe(1_220_000);
  });
});

it('a whole month has only what is taxable, and counts pay per hour for 208 hours', () => {
  const full = (...entries: Parameters<typeof pricedLines>[0]) => fullTaxablePay(pricedLines(entries), PARTS, january.end).toNumber();
  const start = '2026-01-01';
  expect(full(entry('basic', 18_000, start), entry('rent', 40, start, { unit: 'PERCENT' }), entry('bills', 500, start), entry('union', 100, start))).toBe(25_200);
  expect(full(entry('basic', 90, start, { payType: 'HOURLY' }))).toBe(18_720);
});
