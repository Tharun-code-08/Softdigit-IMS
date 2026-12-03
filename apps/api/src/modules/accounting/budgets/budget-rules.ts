import { BudgetAction, Prisma } from '@prisma/client';
import { roundMoney } from '../../../common/utils/money';

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);
const HUNDRED = new Prisma.Decimal(100);

/**
 * What is wrong with a monthly distribution, or null: twelve calendar months, each once, each between 0 and 100 with
 * at most four decimals, adding up to exactly 100.
 */
export function distributionProblem(months: { month: number; percent: Prisma.Decimal.Value }[]): string | null {
  if (months.length !== 12) return 'A distribution gives a share for each of the twelve months';
  const seen = new Set<number>();
  let total = ZERO;
  for (const m of months) {
    if (!Number.isInteger(m.month) || m.month < 1 || m.month > 12) return `Month ${m.month} is not a month (1 to 12)`;
    if (seen.has(m.month)) return `Month ${m.month} is given twice`;
    seen.add(m.month);
    const percent = new Prisma.Decimal(m.percent);
    if (percent.lt(0) || percent.gt(100)) return `Month ${m.month}: a share is between 0 and 100%`;
    if (percent.decimalPlaces() > 4) return `Month ${m.month}: a share has at most four decimals`;
    total = total.add(percent);
  }
  if (!total.eq(HUNDRED)) return `The shares add up to ${total.toFixed(4).replace(/\.?0+$/, '')}%; they must add up to 100%`;
  return null;
}

/** Twelve equal shares adding up to exactly 100: 8.3333 each, with the rounding on December. */
export function evenDistribution(): { month: number; percent: Prisma.Decimal }[] {
  const share = new Prisma.Decimal(100).div(12).toDecimalPlaces(4, Prisma.Decimal.ROUND_DOWN);
  return Array.from({ length: 12 }, (_, i) => ({ month: i + 1, percent: i === 11 ? HUNDRED.sub(share.mul(11)) : share }));
}

/**
 * Each month's weight within the fiscal year: its share in the distribution (by calendar month), or one each when
 * the budget has none (or the distribution gives these months nothing at all), so the year is spread evenly.
 */
export function monthWeights(periodStarts: Date[], distribution: Map<number, Prisma.Decimal.Value> | null): Prisma.Decimal[] {
  if (distribution) {
    const weights = periodStarts.map((start) => new Prisma.Decimal(distribution.get(start.getUTCMonth() + 1) ?? 0));
    if (weights.some((w) => w.gt(0))) return weights;
  }
  return periodStarts.map(() => ONE);
}

/** The budget for the year to the end of each month (the last month is the whole amount), rounded to the paisa. */
export function budgetsToDate(annual: Prisma.Decimal.Value, weights: Prisma.Decimal[]): Prisma.Decimal[] {
  const amount = new Prisma.Decimal(annual);
  const total = weights.reduce((sum, w) => sum.add(w), ZERO);
  let cumulative = ZERO;
  return weights.map((w, i) => {
    cumulative = cumulative.add(w);
    if (i === weights.length - 1 || total.eq(0)) return amount;
    return roundMoney(amount.mul(cumulative).div(total));
  });
}

/** Each month's own budget: the differences of the budgets to date, so the months add up to the year exactly. */
export function monthBudgets(annual: Prisma.Decimal.Value, weights: Prisma.Decimal[]): Prisma.Decimal[] {
  const toDate = budgetsToDate(annual, weights);
  return toDate.map((amount, i) => (i === 0 ? amount : amount.sub(toDate[i - 1])));
}

export type CostCenterNode = { id: string; parentId: string | null; shopId: string | null; isGroup: boolean; code: string; name: string };

/**
 * Which cost center a ledger line counts under: the one it names (journals can), else its shop's (the cost center
 * linked to the shop, a non-group one first, then by code), else the company's top cost center. A budget on a cost
 * center covers the lines counted under it or any cost center below it.
 */
export class CostCenterMap {
  readonly root: CostCenterNode | null;
  private readonly byId: Map<string, CostCenterNode>;
  private readonly ofShop = new Map<string, string>();

  constructor(nodes: CostCenterNode[]) {
    const sorted = [...nodes].sort((a, b) => a.code.localeCompare(b.code));
    this.byId = new Map(sorted.map((n) => [n.id, n]));
    this.root = sorted.find((n) => !n.parentId) ?? null;
    for (const node of [...sorted.filter((n) => !n.isGroup), ...sorted.filter((n) => n.isGroup)]) {
      if (node.shopId && !this.ofShop.has(node.shopId)) this.ofShop.set(node.shopId, node.id);
    }
  }

  get(id: string): CostCenterNode | undefined {
    return this.byId.get(id);
  }

  /** The cost center the line counts under, or null when the company has none. */
  effective(line: { costCenterId: string | null; shopId: string | null }): string | null {
    if (line.costCenterId && this.byId.has(line.costCenterId)) return line.costCenterId;
    if (line.shopId && this.ofShop.has(line.shopId)) return this.ofShop.get(line.shopId)!;
    return this.root?.id ?? null;
  }

  /** Whether `id` is `ancestorId` or below it. */
  isWithin(id: string | null, ancestorId: string): boolean {
    for (let at = id ? this.byId.get(id) : undefined, guard = 0; at && guard < 1000; at = at.parentId ? this.byId.get(at.parentId) : undefined, guard++) {
      if (at.id === ancestorId) return true;
    }
    return false;
  }

  /**
   * The ledger lines a budget on `ancestorId` covers, as SQL can test them: lines naming one of these cost centers,
   * lines with none whose shop's cost center is one of them, and, for the top cost center, lines with neither.
   */
  scope(ancestorId: string): { costCenterIds: string[]; shopIds: string[]; unassigned: boolean; mappedShopIds: string[] } {
    const costCenterIds = [...this.byId.keys()].filter((id) => this.isWithin(id, ancestorId));
    const shopIds = [...this.ofShop.entries()].filter(([, cc]) => this.isWithin(cc, ancestorId)).map(([shop]) => shop);
    return { costCenterIds, shopIds, unassigned: this.root?.id === ancestorId, mappedShopIds: [...this.ofShop.keys()] };
  }
}

export type BudgetCheck = 'ANNUAL' | 'MONTHLY';

/** A budget's dimension value as reports and messages name it: "Project P-1 Fit-out". */
export type DimensionValueRef = { id: string; code: string; name: string; dimension: string };

export const dimensionValueLabel = (v: DimensionValueRef) => `${v.dimension} ${v.code} ${v.name}`;

/** The reference for a budget's dimension value as read with its dimension's name, or null. */
export const dimensionValueRef = (v: { id: string; code: string; name: string; dimension: { name: string } } | null | undefined): DimensionValueRef | null =>
  v ? { id: v.id, code: v.code, name: v.name, dimension: v.dimension.name } : null;

export type BudgetBreach = {
  budgetId: string;
  check: BudgetCheck;
  action: BudgetAction;
  account: { id: string; code: string; name: string };
  costCenter: { id: string; code: string; name: string };
  /** The dimension value the budget is for (slice 10.1c), or null for the whole cost center. */
  dimensionValue: DimensionValueRef | null;
  /** The budget for the year, or for the year to the end of the posting's month. */
  budget: Prisma.Decimal;
  /** Actual expense before and after the posting (over the same span). */
  before: Prisma.Decimal;
  after: Prisma.Decimal;
  /** "2026-27", or the month name ("Nov 2026") for the running monthly check. */
  span: string;
};

export type BudgetLineState = {
  budgetId: string;
  annualAction: BudgetAction;
  monthlyAction: BudgetAction;
  account: BudgetBreach['account'];
  costCenter: BudgetBreach['costCenter'];
  dimensionValue?: DimensionValueRef | null;
  annual: Prisma.Decimal;
  toMonthEnd: Prisma.Decimal;
  /** Actual expense before the posting: for the whole fiscal year, and from its start to the end of the posting's month. */
  actualYear: Prisma.Decimal;
  actualToMonthEnd: Prisma.Decimal;
  /** What the posting adds (debits less credits); only an increase is checked. */
  movement: Prisma.Decimal;
  yearLabel: string;
  monthLabel: string;
};

/** The checks a posting fails: over the year's budget, or over the budget to the end of its month, unless ignored. */
export function budgetBreaches(line: BudgetLineState): BudgetBreach[] {
  if (line.movement.lte(0)) return [];
  const out: BudgetBreach[] = [];
  const common = { budgetId: line.budgetId, account: line.account, costCenter: line.costCenter, dimensionValue: line.dimensionValue ?? null };
  const yearAfter = line.actualYear.add(line.movement);
  if (line.annualAction !== BudgetAction.IGNORE && yearAfter.gt(line.annual)) {
    out.push({ ...common, check: 'ANNUAL', action: line.annualAction, budget: line.annual, before: line.actualYear, after: yearAfter, span: line.yearLabel });
  }
  const monthAfter = line.actualToMonthEnd.add(line.movement);
  if (line.monthlyAction !== BudgetAction.IGNORE && monthAfter.gt(line.toMonthEnd)) {
    out.push({ ...common, check: 'MONTHLY', action: line.monthlyAction, budget: line.toMonthEnd, before: line.actualToMonthEnd, after: monthAfter, span: line.monthLabel });
  }
  return out;
}

/**
 * "5201 Rent at Main Shop: the budget for 2026-27 is 120000.00; this takes it to 125000.00, 5000.00 over.", with
 * " for Project P-1 Fit-out" after the cost center for a budget for a dimension value.
 */
export function breachMessage(breach: BudgetBreach, opening = ''): string {
  const value = breach.dimensionValue ? ` for ${dimensionValueLabel(breach.dimensionValue)}` : '';
  const where = `${breach.account.code} ${breach.account.name} at ${breach.costCenter.name}${value}`;
  const span = breach.check === 'ANNUAL' ? `for ${breach.span}` : `to the end of ${breach.span}`;
  const over = breach.after.sub(breach.budget);
  return `${opening}${where}: the budget ${span} is ${breach.budget.toFixed(2)}; this takes it to ${breach.after.toFixed(2)}, ${over.toFixed(2)} over`;
}

/** The variance of a budget line: budget less actual (negative when over), and the share of the budget used. */
export function variance(budget: Prisma.Decimal.Value, actual: Prisma.Decimal.Value): { variance: Prisma.Decimal; usedPercent: Prisma.Decimal | null } {
  const b = new Prisma.Decimal(budget);
  const a = new Prisma.Decimal(actual);
  return { variance: b.sub(a), usedPercent: b.gt(0) ? a.mul(100).div(b).toDecimalPlaces(1, Prisma.Decimal.ROUND_HALF_UP) : null };
}
