import { BudgetAction, Prisma } from '@prisma/client';
import {
  breachMessage,
  budgetBreaches,
  budgetsToDate,
  CostCenterMap,
  distributionProblem,
  evenDistribution,
  monthBudgets,
  monthWeights,
  variance,
  type BudgetLineState,
} from './budget-rules';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
/** April 2026 to March 2027, as the fiscal year's periods start. */
const aprilYear = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 3 + i, 1)));

describe('monthly distributions', () => {
  it('accepts twelve months adding up to exactly 100', () => {
    expect(distributionProblem(evenDistribution())).toBeNull();
    expect(evenDistribution().reduce((s, m) => s.add(m.percent), D(0)).toString()).toBe('100');
    expect(evenDistribution()[0].percent.toString()).toBe('8.3333');
    expect(evenDistribution()[11].percent.toString()).toBe('8.3337');
  });

  it('refuses a wrong count, a repeated or unknown month, a bad share or a total other than 100', () => {
    const even = evenDistribution();
    expect(distributionProblem(even.slice(0, 11))).toMatch(/twelve months/);
    expect(distributionProblem([...even.slice(0, 11), { month: 1, percent: even[11].percent }])).toMatch(/given twice/);
    expect(distributionProblem([...even.slice(0, 11), { month: 13, percent: even[11].percent }])).toMatch(/not a month/);
    expect(distributionProblem([{ month: 1, percent: -1 }, ...even.slice(1)])).toMatch(/between 0 and 100/);
    expect(distributionProblem([{ month: 1, percent: '8.33331' }, ...even.slice(1)])).toMatch(/four decimals/);
    expect(distributionProblem([{ month: 1, percent: 9 }, ...even.slice(1)])).toMatch(/add up to 100\.6667%/);
  });
});

describe('spreading a budget over the months', () => {
  it('spreads evenly without a distribution, the budget to date reaching the whole amount in the last month', () => {
    const weights = monthWeights(aprilYear, null);
    const toDate = budgetsToDate(12000, weights);
    expect(toDate.map((d) => d.toNumber())).toEqual([1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000]);
    // 100 over twelve months rounds each month to date; the months still add up to the year exactly.
    expect(budgetsToDate(100, weights).map((d) => d.toFixed(2)).slice(0, 3)).toEqual(['8.33', '16.67', '25.00']);
    const months = monthBudgets(100, weights);
    expect(months.reduce((s, m) => s.add(m), D(0)).toFixed(2)).toBe('100.00');
    expect(months[11].toFixed(2)).toBe('8.33');
  });

  it('follows a distribution by calendar month, whichever month the fiscal year starts in', () => {
    // 30% in October and November (Diwali), the rest evenly over the other ten months.
    const distribution = new Map<number, Prisma.Decimal.Value>([...Array.from({ length: 12 }, (_, i) => [i + 1, 4] as [number, number]), [10, 30], [11, 30]]);
    const weights = monthWeights(aprilYear, distribution);
    expect(weights.map((w) => w.toNumber())).toEqual([4, 4, 4, 4, 4, 4, 30, 30, 4, 4, 4, 4]);
    const toDate = budgetsToDate(100000, weights);
    expect(toDate[5].toFixed(2)).toBe('24000.00'); // April-September: 6 x 4%
    expect(toDate[7].toFixed(2)).toBe('84000.00'); // ...plus October and November
    expect(toDate[11].toFixed(2)).toBe('100000.00');
  });

  it('spreads evenly when the distribution gives the year nothing', () => {
    expect(monthWeights(aprilYear, new Map()).every((w) => w.eq(1))).toBe(true);
  });
});

describe('which cost center a ledger line counts under', () => {
  const map = new CostCenterMap([
    { id: 'main', parentId: null, shopId: null, isGroup: true, code: 'MAIN', name: 'Company' },
    { id: 'cc-a', parentId: 'main', shopId: 'shop-a', isGroup: false, code: 'S1', name: 'Shop A' },
    { id: 'cc-b', parentId: 'main', shopId: 'shop-b', isGroup: false, code: 'S2', name: 'Shop B' },
    { id: 'grp', parentId: 'main', shopId: 'shop-b', isGroup: true, code: 'G', name: 'Group' },
    { id: 'dept', parentId: 'grp', shopId: null, isGroup: false, code: 'G1', name: 'Dept' },
  ]);

  it('its own cost center, else its shop’s (a non-group one first), else the top one', () => {
    expect(map.effective({ costCenterId: 'dept', shopId: 'shop-a' })).toBe('dept');
    expect(map.effective({ costCenterId: null, shopId: 'shop-a' })).toBe('cc-a');
    expect(map.effective({ costCenterId: null, shopId: 'shop-b' })).toBe('cc-b');
    expect(map.effective({ costCenterId: null, shopId: 'shop-z' })).toBe('main');
    expect(map.effective({ costCenterId: null, shopId: null })).toBe('main');
  });

  it('a budget on a cost center covers the ones under it', () => {
    expect(map.isWithin('dept', 'main')).toBe(true);
    expect(map.isWithin('dept', 'grp')).toBe(true);
    expect(map.isWithin('cc-a', 'grp')).toBe(false);
    expect(map.isWithin(null, 'main')).toBe(false);
  });

  it('scopes a budget for SQL: named cost centers, shops counted under them, and for the top one the rest', () => {
    expect(map.scope('cc-a')).toEqual({ costCenterIds: ['cc-a'], shopIds: ['shop-a'], unassigned: false, mappedShopIds: ['shop-a', 'shop-b'] });
    const top = map.scope('main');
    expect(top.costCenterIds.sort()).toEqual(['cc-a', 'cc-b', 'dept', 'grp', 'main']);
    expect(top.shopIds.sort()).toEqual(['shop-a', 'shop-b']);
    expect(top.unassigned).toBe(true);
    expect(map.scope('grp')).toEqual({ costCenterIds: ['grp', 'dept'], shopIds: [], unassigned: false, mappedShopIds: ['shop-a', 'shop-b'] });
  });
});

describe('budget checks', () => {
  const state = (overrides: Partial<BudgetLineState> = {}): BudgetLineState => ({
    budgetId: 'b1',
    annualAction: BudgetAction.STOP,
    monthlyAction: BudgetAction.WARN,
    account: { id: 'rent', code: '5201', name: 'Rent' },
    costCenter: { id: 'cc-a', code: 'S1', name: 'Shop A' },
    annual: D(120000),
    toMonthEnd: D(80000),
    actualYear: D(75000),
    actualToMonthEnd: D(75000),
    movement: D(4000),
    yearLabel: '2026-27',
    monthLabel: 'Nov 2026',
    ...overrides,
  });

  it('passes a posting that stays within both budgets, or that lowers the expense', () => {
    expect(budgetBreaches(state())).toEqual([]);
    expect(budgetBreaches(state({ movement: D(5000) }))).toEqual([]); // exactly on budget is not over
    expect(budgetBreaches(state({ movement: D(-100000) }))).toEqual([]);
  });

  it('flags going over the budget to the end of the month with its action', () => {
    const [breach, ...rest] = budgetBreaches(state({ movement: D(6000) }));
    expect(rest).toEqual([]);
    expect(breach).toMatchObject({ check: 'MONTHLY', action: BudgetAction.WARN, span: 'Nov 2026' });
    expect(breach.after.toFixed(2)).toBe('81000.00');
    expect(breachMessage(breach, 'Over budget: ')).toBe('Over budget: 5201 Rent at Shop A: the budget to the end of Nov 2026 is 80000.00; this takes it to 81000.00, 1000.00 over');
  });

  it('flags going over the year (counting later months already posted), and skips a check set to ignore', () => {
    const breaches = budgetBreaches(state({ actualYear: D(118000), movement: D(6000) }));
    expect(breaches.map((b) => [b.check, b.action])).toEqual([
      ['ANNUAL', BudgetAction.STOP],
      ['MONTHLY', BudgetAction.WARN],
    ]);
    expect(breachMessage(breaches[0])).toBe('5201 Rent at Shop A: the budget for 2026-27 is 120000.00; this takes it to 124000.00, 4000.00 over');
    expect(budgetBreaches(state({ actualYear: D(118000), movement: D(6000), annualAction: BudgetAction.IGNORE, monthlyAction: BudgetAction.IGNORE }))).toEqual([]);
  });

  it('names the dimension value of a budget for one, and carries it on the breach', () => {
    const value = { id: 'p1', code: 'P-1', name: 'Fit-out', dimension: 'Project' };
    const [breach] = budgetBreaches(state({ dimensionValue: value, movement: D(6000) }));
    expect(breach.dimensionValue).toEqual(value);
    expect(breachMessage(breach)).toBe('5201 Rent at Shop A for Project P-1 Fit-out: the budget to the end of Nov 2026 is 80000.00; this takes it to 81000.00, 1000.00 over');
    expect(budgetBreaches(state({ movement: D(6000) }))[0].dimensionValue).toBeNull();
  });

  it('a zero budget means any expense is over it', () => {
    expect(budgetBreaches(state({ annual: D(0), toMonthEnd: D(0), actualYear: D(0), actualToMonthEnd: D(0), movement: D(1) })).map((b) => b.check)).toEqual(['ANNUAL', 'MONTHLY']);
  });
});

describe('variance', () => {
  it('is budget less actual, negative when over, with the share used', () => {
    expect(variance(1000, 250)).toEqual({ variance: D(750), usedPercent: D(25) });
    expect(variance(1000, 1200).variance.toNumber()).toBe(-200);
    expect(variance(0, 50).usedPercent).toBeNull();
    expect(variance(3, 1).usedPercent?.toString()).toBe('33.3');
  });
});
