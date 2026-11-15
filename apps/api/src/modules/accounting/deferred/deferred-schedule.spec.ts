import { Prisma } from '@prisma/client';
import { daysBetween, deferralSlices, servicePeriod } from './deferred-schedule';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const show = (slices: ReturnType<typeof deferralSlices>) => slices.map((s) => [s.periodStart.toISOString().slice(0, 10), s.periodEnd.toISOString().slice(0, 10), s.days, s.amount.toFixed(2)]);
const sum = (slices: ReturnType<typeof deferralSlices>) => slices.reduce((t, s) => t.add(s.amount), new Prisma.Decimal(0)).toFixed(2);

describe('deferred schedules', () => {
  it('counts days with both ends included', () => {
    expect(daysBetween(d('2026-11-01'), d('2026-11-30'))).toBe(30);
    expect(daysBetween(d('2026-11-15'), d('2026-11-15'))).toBe(1);
    expect(daysBetween(d('2026-11-01'), d('2027-10-31'))).toBe(365);
  });

  it('recognizes a year of service month by month, by days, adding up exactly', () => {
    const slices = deferralSlices('12000', d('2026-11-01'), d('2027-10-31'));
    expect(slices).toHaveLength(12);
    // November: 30 of 365 days; February 2027: 28.
    expect(show(slices).slice(0, 4)).toEqual([
      ['2026-11-01', '2026-11-30', 30, '986.30'],
      ['2026-12-01', '2026-12-31', 31, '1019.18'],
      ['2027-01-01', '2027-01-31', 31, '1019.18'],
      ['2027-02-01', '2027-02-28', 28, '920.55'],
    ]);
    expect(sum(slices)).toBe('12000.00');
  });

  it('splits part months at both ends, and keeps a period within one month whole', () => {
    expect(show(deferralSlices('1000', d('2026-11-16'), d('2027-01-15')))).toEqual([
      ['2026-11-16', '2026-11-30', 15, '245.90'],
      ['2026-12-01', '2026-12-31', 31, '508.20'],
      ['2027-01-01', '2027-01-15', 15, '245.90'],
    ]);
    expect(show(deferralSlices('99.99', d('2026-11-03'), d('2026-11-20')))).toEqual([['2026-11-03', '2026-11-20', 18, '99.99']]);
    // Shares that round up leave the last slice the rest: 0.01 over three equal months.
    expect(show(deferralSlices('0.01', d('2026-01-01'), d('2026-03-31'))).map((s) => s[3])).toEqual(['0.00', '0.00', '0.01']);
  });

  it('reads a service period: both dates or neither, in order, at most ten years', () => {
    expect(servicePeriod(undefined, undefined, 'Line 1')).toBeNull();
    expect(servicePeriod('2026-11-01', '2027-10-31', 'Line 1')).toEqual({ start: d('2026-11-01'), end: d('2027-10-31') });
    expect(() => servicePeriod('2026-11-01', undefined, 'Line 2')).toThrow(/^Line 2: give the service period's start and end/);
    expect(() => servicePeriod('2026-11-30', '2026-11-01', 'Line 1')).toThrow(/ends \(2026-11-01\) before it starts \(2026-11-30\)/);
    expect(() => servicePeriod('2026-01-01', '2036-01-31', 'Line 1')).toThrow(/at most 10 years/);
  });
});
