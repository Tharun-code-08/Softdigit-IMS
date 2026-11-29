import { describe, expect, it } from 'vitest';
import { fiscalYear, isDate, periodRange, rangeProblem } from './periods';

describe('Report and statement periods (mobile 2.2)', () => {
  it('finds the financial year (April start by default, any start month)', () => {
    expect(fiscalYear('2026-11-29')).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(fiscalYear('2027-02-10')).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(fiscalYear('2026-11-29', 1)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(fiscalYear('2026-06-15', 7)).toEqual({ from: '2025-07-01', to: '2026-06-30' });
  });

  it('works out each period to date', () => {
    expect(periodRange('this-month', '2026-11-29')).toEqual({ from: '2026-11-01', to: '2026-11-29' });
    expect(periodRange('last-month', '2026-11-29')).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(periodRange('last-month', '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodRange('last-month', '2028-03-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodRange('this-fy', '2026-11-29')).toEqual({ from: '2026-04-01', to: '2026-11-29' });
  });

  it('follows the financial year’s quarters', () => {
    expect(periodRange('this-quarter', '2026-11-29')).toEqual({ from: '2026-10-01', to: '2026-11-29' });
    expect(periodRange('this-quarter', '2026-05-02')).toEqual({ from: '2026-04-01', to: '2026-05-02' });
    expect(periodRange('this-quarter', '2027-02-14')).toEqual({ from: '2027-01-01', to: '2027-02-14' });
    // A year starting in February: Nov–Jan is a quarter.
    expect(periodRange('this-quarter', '2027-01-10', 2)).toEqual({ from: '2026-11-01', to: '2027-01-10' });
  });

  it('checks picked dates', () => {
    expect(isDate('2026-02-30')).toBe(false);
    expect(isDate('2028-02-29')).toBe(true);
    expect(rangeProblem({ from: '2026-11-01', to: '2026-10-01' })).toMatch(/before/);
    expect(rangeProblem({ from: '2026-11-01' })).toMatch(/both dates/);
    expect(rangeProblem({ from: '2026-11-01', to: '2026-11-30' })).toBeNull();
  });
});
