import { DepreciationMethod, Prisma } from '@prisma/client';
import { addMonths, assetProblem, depreciationSchedule, fiscalYearOf, lifeEnd, scheduleTotal, wdvRate, type DepreciationInput } from './asset-depreciation';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const asset = (over: Partial<DepreciationInput> = {}): DepreciationInput => ({
  method: DepreciationMethod.STRAIGHT_LINE,
  grossCost: 120000,
  residualValue: 6000,
  openingAccumulated: 0,
  startDate: d('2026-04-01'),
  usefulLifeMonths: 60,
  fiscalYearStartMonth: 4,
  ...over,
});
/** Amounts per fiscal year (April to March). */
const byYear = (slices: { periodEnd: Date; amount: Prisma.Decimal }[]) => {
  const out = new Map<number, Prisma.Decimal>();
  for (const s of slices) {
    const year = fiscalYearOf(s.periodEnd, 4).start.getUTCFullYear();
    out.set(year, (out.get(year) ?? new Prisma.Decimal(0)).add(s.amount));
  }
  return [...out.entries()].map(([year, amount]) => [year, amount.toFixed(2)]);
};

describe('asset dates', () => {
  it('adds months keeping the day, or the last day of a shorter month', () => {
    expect(iso(addMonths(d('2026-01-31'), 1))).toBe('2026-02-28');
    expect(iso(addMonths(d('2026-11-16'), 14))).toBe('2028-01-16');
    expect(iso(lifeEnd(d('2026-04-01'), 60))).toBe('2031-03-31');
    expect(iso(lifeEnd(d('2026-11-16'), 12))).toBe('2027-11-15');
  });

  it('finds the fiscal year of a date', () => {
    expect([fiscalYearOf(d('2026-11-16'), 4), fiscalYearOf(d('2027-02-01'), 4)].map((fy) => `${iso(fy.start)}..${iso(fy.end)}`)).toEqual(['2026-04-01..2027-03-31', '2026-04-01..2027-03-31']);
    expect(iso(fiscalYearOf(d('2026-11-16'), 1).end)).toBe('2026-12-31');
  });
});

describe('straight-line depreciation', () => {
  it('spreads cost less residual value over the useful life by days, to the paisa', () => {
    const slices = depreciationSchedule(asset());
    expect(slices).toHaveLength(60);
    expect(scheduleTotal(slices).toFixed(2)).toBe('114000.00');
    expect([iso(slices[0].periodStart), iso(slices[0].periodEnd), iso(slices[59].periodEnd)]).toEqual(['2026-04-01', '2026-04-30', '2031-03-31']);
    // 114,000 over 1,826 days: 30 days in April, 31 in May.
    expect([slices[0].amount.toFixed(2), slices[1].amount.toFixed(2)]).toEqual(['1872.95', '1935.38']);
  });

  it('starts part-way through a month, and counts what was charged before', () => {
    const slices = depreciationSchedule(asset({ startDate: d('2026-11-16'), usefulLifeMonths: 12, grossCost: 36500, residualValue: 0 }));
    expect(slices).toHaveLength(13);
    expect([slices[0].amount.toFixed(2), iso(slices[12].periodEnd), slices[12].amount.toFixed(2)]).toEqual(['1500.00', '2027-11-15', '1500.00']);
    const older = depreciationSchedule(asset({ openingAccumulated: 54000 }));
    expect(scheduleTotal(older).toFixed(2)).toBe('60000.00');
  });

  it('has nothing to depreciate once only the residual value is left', () => {
    expect(depreciationSchedule(asset({ openingAccumulated: 114000 }))).toEqual([]);
  });
});

describe('written-down-value depreciation', () => {
  it('works out the rate that reaches the residual value over the life', () => {
    // 1 − (5,000 ÷ 100,000)^(1/5) = 45.07%
    expect(wdvRate({ grossCost: 100000, residualValue: 5000, openingAccumulated: 0, usefulLifeMonths: 60 })!.toFixed(4)).toBe('0.4507');
    expect(wdvRate({ grossCost: 100000, residualValue: 0, openingAccumulated: 0, usefulLifeMonths: 60 })).toBeNull();
  });

  it('takes the rate on what is left each fiscal year, ending exactly at the residual value', () => {
    const slices = depreciationSchedule(asset({ method: DepreciationMethod.WRITTEN_DOWN_VALUE, grossCost: 100000, residualValue: 5000 }));
    expect(slices).toHaveLength(60);
    expect(scheduleTotal(slices).toFixed(2)).toBe('95000.00');
    expect(byYear(slices)).toEqual([
      [2026, '45071.97'],
      [2027, '24757.15'],
      [2028, '13598.61'],
      [2029, '7469.45'],
      [2030, '4102.82'],
    ]);
  });

  it('charges a part first year pro rata by days, and the rest in the last year', () => {
    const slices = depreciationSchedule(asset({ method: DepreciationMethod.WRITTEN_DOWN_VALUE, grossCost: 100000, residualValue: 5000, startDate: d('2026-10-01') }));
    // 1 October to 31 March is 182 of 365 days: 100,000 × 45.07% × 182 ÷ 365.
    expect(byYear(slices)[0]).toEqual([2026, '22474.24']);
    expect(scheduleTotal(slices).toFixed(2)).toBe('95000.00');
    expect(iso(slices[slices.length - 1].periodEnd)).toBe('2031-09-30');
  });
});

describe('asset checks', () => {
  const base = { method: DepreciationMethod.STRAIGHT_LINE, grossCost: 1000, residualValue: 50, openingAccumulated: 0, usefulLifeMonths: 36 };
  it('accepts sound figures and names what is wrong with others', () => {
    expect(assetProblem(base)).toBeNull();
    expect(assetProblem({ ...base, grossCost: 0 })).toMatch(/more than zero/);
    expect(assetProblem({ ...base, residualValue: -1 })).toMatch(/negative/);
    expect(assetProblem({ ...base, openingAccumulated: 960 })).toMatch(/more than the cost/);
    expect(assetProblem({ ...base, usefulLifeMonths: 0 })).toMatch(/1 to 1200 months/);
    expect(assetProblem({ ...base, method: DepreciationMethod.WRITTEN_DOWN_VALUE, residualValue: 0 })).toMatch(/needs a residual value/);
  });
});
