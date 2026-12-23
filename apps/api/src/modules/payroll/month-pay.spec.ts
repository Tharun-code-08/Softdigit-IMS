import { Prisma, type PayLineEndReason } from '@prisma/client';
import { componentMonthPay, payMonth } from './month-pay';
import { parseDay } from './pay-lines';

const pay = (amount: string, from = '2020-01-01', to: string | null = null, endReason: PayLineEndReason | null = null) => ({
  amount: new Prisma.Decimal(amount),
  effectiveFrom: parseDay(from),
  effectiveTo: to ? parseDay(to) : null,
  endReason,
});
const november = payMonth(2026, 11);
const always = { joiningDate: null, exitDate: null };
const total = (...args: Parameters<typeof componentMonthPay>) => componentMonthPay(...args)?.toFixed(2) ?? null;

describe("one component's pay for a month", () => {
  it('pays the full amount for a full month, whatever its length', () => {
    expect(total([pay('18000')], always, november)).toBe('18000.00');
    expect(total([pay('18000')], always, payMonth(2027, 2))).toBe('18000.00');
    expect(payMonth(2028, 2).days).toBe(29);
  });

  it('a joiner on 18 November is paid 13 of 30 days', () => {
    expect(total([pay('18000')], { joiningDate: parseDay('2026-11-18'), exitDate: null }, november)).toBe('7800.00');
  });

  it('a raise on 16 November pays both rates', () => {
    const lines = [pay('18000', '2026-01-01', '2026-11-15', 'REPLACED'), pay('21000', '2026-11-16')];
    expect(total(lines, always, november)).toBe('19500.00');
  });

  it('counts the last day, and joining and leaving in one month', () => {
    expect(total([pay('30000')], { joiningDate: null, exitDate: parseDay('2026-11-10') }, november)).toBe('10000.00');
    expect(total([pay('30000')], { joiningDate: parseDay('2026-11-10'), exitDate: parseDay('2026-11-10') }, november)).toBe('1000.00');
  });

  it('rounds once, half up', () => {
    // Three thirds of 100.00: each part alone would round to 33.33.
    const thirds = [pay('100', '2026-11-01', '2026-11-10'), pay('100', '2026-11-11', '2026-11-20'), pay('100', '2026-11-21')];
    expect(total(thirds, always, november)).toBe('100.00');
    // 0.15 x 1/30 = 0.005 exactly.
    expect(total([pay('0.15')], { joiningDate: parseDay('2026-11-30'), exitDate: null }, november)).toBe('0.01');
  });

  it('is null when nothing is paid, and zero when the amount is zero', () => {
    expect(total([], always, november)).toBeNull();
    expect(total([pay('500', '2026-12-01')], always, november)).toBeNull();
    expect(total([pay('500', '2026-01-01', null, 'CORRECTED')], always, november)).toBeNull();
    expect(total([pay('500')], { joiningDate: parseDay('2026-12-01'), exitDate: null }, november)).toBeNull();
    expect(total([pay('500', '2026-11-01', '2026-11-10')], { joiningDate: parseDay('2026-11-18'), exitDate: null }, november)).toBeNull();
    expect(total([pay('0')], always, november)).toBe('0.00');
  });
});
