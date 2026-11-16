import { Prisma } from '@prisma/client';
import type { ChartAccount, ReportColumn } from './statement-builders';

const ZERO = new Prisma.Decimal(0);
const sumOf = (ids: Iterable<string>, amount: (id: string) => Prisma.Decimal) => {
  let total = ZERO;
  for (const id of ids) total = total.add(amount(id));
  return total;
};

/**
 * The parts of the chart the analysis reads. The template's groups have no keys of their own, so each group is found
 * through an account the template seeds under it (Current Assets is the top group above Debtors, Direct Expenses the
 * one above Cost of Goods Sold…): renaming or renumbering them changes nothing.
 */
export type ChartClasses = {
  /** Postable accounts under each group (empty when the group cannot be found). */
  currentAssets: Set<string>;
  currentLiabilities: Set<string>;
  loans: Set<string>;
  directIncome: Set<string>;
  directExpense: Set<string>;
  /** Postable accounts by type and root. */
  stock: Set<string>;
  cash: Set<string>;
  receivable: Set<string>;
  payable: Set<string>;
  fixedAssets: Set<string>;
  income: Set<string>;
  expense: Set<string>;
  asset: Set<string>;
  equity: Set<string>;
};

/** The group just below the root that holds the account with this template key, or null. */
export function topGroupId(accounts: ChartAccount[], key: string): string | null {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  let at = accounts.find((a) => a.templateKey === key);
  const path: ChartAccount[] = [];
  for (let guard = 0; at && guard < 100; guard++, at = at.parentId ? byId.get(at.parentId) : undefined) path.push(at);
  // path: the account … its root group. The group under the root is the second from the end.
  return path.length >= 3 ? path[path.length - 2].id : null;
}

export function classifyChart(accounts: ChartAccount[]): ChartClasses {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const topGroupOf = (key: string) => topGroupId(accounts, key);
  const children = new Map<string, string[]>();
  for (const a of accounts) if (a.parentId) children.set(a.parentId, [...(children.get(a.parentId) ?? []), a.id]);
  const postableUnder = (groupId: string | null): Set<string> => {
    const out = new Set<string>();
    if (!groupId) return out;
    const stack = [groupId];
    while (stack.length) {
      const id = stack.pop()!;
      const account = byId.get(id);
      if (account && !account.isGroup) out.add(id);
      stack.push(...(children.get(id) ?? []));
    }
    return out;
  };
  const postable = accounts.filter((a) => !a.isGroup);
  const where = (test: (a: ChartAccount) => boolean) => new Set(postable.filter(test).map((a) => a.id));
  return {
    currentAssets: postableUnder(topGroupOf('debtors')),
    currentLiabilities: postableUnder(topGroupOf('creditors')),
    loans: postableUnder(topGroupOf('secured_loans')),
    directIncome: postableUnder(topGroupOf('sales')),
    directExpense: postableUnder(topGroupOf('cost_of_goods_sold')),
    stock: where((a) => a.accountType === 'STOCK'),
    cash: where((a) => a.accountType === 'BANK' || a.accountType === 'CASH'),
    receivable: where((a) => a.accountType === 'RECEIVABLE'),
    payable: where((a) => a.accountType === 'PAYABLE'),
    fixedAssets: where((a) => a.accountType === 'FIXED_ASSET' || a.accountType === 'ACCUMULATED_DEPRECIATION' || a.accountType === 'CAPITAL_WORK_IN_PROGRESS'),
    income: where((a) => a.rootType === 'INCOME'),
    expense: where((a) => a.rootType === 'EXPENSE'),
    asset: where((a) => a.rootType === 'ASSET'),
    equity: where((a) => a.rootType === 'EQUITY'),
  };
}

/** One account's figures for a period: its balance (debit positive) at the start and end, and what moved in it. */
export type PeriodFigures = {
  /** Debit-positive balance at the end of the day before the period. */
  opening: (accountId: string) => Prisma.Decimal;
  /** Debit-positive balance at the end of the period (year-end closings included, as on the balance sheet). */
  closing: (accountId: string) => Prisma.Decimal;
  /** Debits and credits within the period, year-end closings left out (as in the profit and loss). */
  debits: (accountId: string) => Prisma.Decimal;
  credits: (accountId: string) => Prisma.Decimal;
};

export type RatioGroup = 'LIQUIDITY' | 'SOLVENCY' | 'PROFITABILITY' | 'TURNOVER';
export type RatioKey =
  | 'CURRENT_RATIO'
  | 'QUICK_RATIO'
  | 'CASH_RATIO'
  | 'DEBT_EQUITY'
  | 'GROSS_MARGIN'
  | 'NET_MARGIN'
  | 'RETURN_ON_ASSETS'
  | 'RETURN_ON_EQUITY'
  | 'DEBTOR_TURNOVER'
  | 'DEBTOR_DAYS'
  | 'CREDITOR_TURNOVER'
  | 'CREDITOR_DAYS'
  | 'INVENTORY_TURNOVER'
  | 'INVENTORY_DAYS'
  | 'FIXED_ASSET_TURNOVER';

export type RatioUnit = 'TIMES' | 'PERCENT' | 'DAYS';
export type RatioDefinition = { key: RatioKey; group: RatioGroup; label: string; unit: RatioUnit; formula: string };

export const RATIOS: RatioDefinition[] = [
  { key: 'CURRENT_RATIO', group: 'LIQUIDITY', label: 'Current ratio', unit: 'TIMES', formula: 'Current assets ÷ current liabilities' },
  { key: 'QUICK_RATIO', group: 'LIQUIDITY', label: 'Quick ratio', unit: 'TIMES', formula: '(Current assets − stock) ÷ current liabilities' },
  { key: 'CASH_RATIO', group: 'LIQUIDITY', label: 'Cash ratio', unit: 'TIMES', formula: 'Cash and bank ÷ current liabilities' },
  { key: 'DEBT_EQUITY', group: 'SOLVENCY', label: 'Debt to equity', unit: 'TIMES', formula: 'Loans ÷ (equity + profit not yet closed)' },
  { key: 'GROSS_MARGIN', group: 'PROFITABILITY', label: 'Gross profit margin', unit: 'PERCENT', formula: '(Direct income − direct expenses) ÷ direct income' },
  { key: 'NET_MARGIN', group: 'PROFITABILITY', label: 'Net profit margin', unit: 'PERCENT', formula: 'Net profit ÷ income' },
  { key: 'RETURN_ON_ASSETS', group: 'PROFITABILITY', label: 'Return on assets', unit: 'PERCENT', formula: 'Net profit ÷ average total assets' },
  { key: 'RETURN_ON_EQUITY', group: 'PROFITABILITY', label: 'Return on equity', unit: 'PERCENT', formula: 'Net profit ÷ average equity' },
  { key: 'DEBTOR_TURNOVER', group: 'TURNOVER', label: 'Debtor turnover', unit: 'TIMES', formula: 'Direct income ÷ average debtors' },
  { key: 'DEBTOR_DAYS', group: 'TURNOVER', label: 'Debtor days', unit: 'DAYS', formula: 'Days in the period ÷ debtor turnover' },
  { key: 'CREDITOR_TURNOVER', group: 'TURNOVER', label: 'Creditor turnover', unit: 'TIMES', formula: 'Purchases on credit ÷ average creditors' },
  { key: 'CREDITOR_DAYS', group: 'TURNOVER', label: 'Creditor days', unit: 'DAYS', formula: 'Days in the period ÷ creditor turnover' },
  { key: 'INVENTORY_TURNOVER', group: 'TURNOVER', label: 'Inventory turnover', unit: 'TIMES', formula: 'Direct expenses ÷ average stock' },
  { key: 'INVENTORY_DAYS', group: 'TURNOVER', label: 'Inventory days', unit: 'DAYS', formula: 'Days in the period ÷ inventory turnover' },
  { key: 'FIXED_ASSET_TURNOVER', group: 'TURNOVER', label: 'Fixed asset turnover', unit: 'TIMES', formula: 'Direct income ÷ average net fixed assets' },
];

/** The figures each ratio is built from, for one period. */
export type RatioInputs = {
  days: number;
  currentAssets: Prisma.Decimal;
  currentLiabilities: Prisma.Decimal;
  stock: Prisma.Decimal;
  cash: Prisma.Decimal;
  loans: Prisma.Decimal;
  equity: Prisma.Decimal;
  income: Prisma.Decimal;
  directIncome: Prisma.Decimal;
  directExpense: Prisma.Decimal;
  netProfit: Prisma.Decimal;
  averageAssets: Prisma.Decimal;
  averageEquity: Prisma.Decimal;
  averageDebtors: Prisma.Decimal;
  averageCreditors: Prisma.Decimal;
  averageStock: Prisma.Decimal;
  averageFixedAssets: Prisma.Decimal;
  purchasesOnCredit: Prisma.Decimal;
};

/** The figures for one period, read the way a balance sheet and a profit and loss read them (credits positive for liabilities, equity and income). */
export function ratioInputs(classes: ChartClasses, f: PeriodFigures, days: number): RatioInputs {
  const at = (ids: Set<string>, when: 'opening' | 'closing') => sumOf(ids, f[when]);
  const avg = (ids: Set<string>, sign = 1) => at(ids, 'opening').add(at(ids, 'closing')).div(2).mul(sign);
  const moved = (ids: Set<string>) => sumOf(ids, (id) => f.debits(id).sub(f.credits(id)));
  const income = moved(classes.income).neg();
  const expense = moved(classes.expense);
  // Equity on a balance sheet carries the profit not yet closed into it.
  const equityAt = (when: 'opening' | 'closing') => at(classes.equity, when).add(at(classes.income, when)).add(at(classes.expense, when)).neg();
  return {
    days,
    currentAssets: at(classes.currentAssets, 'closing'),
    currentLiabilities: at(classes.currentLiabilities, 'closing').neg(),
    stock: at(classes.stock, 'closing'),
    cash: at(classes.cash, 'closing'),
    loans: at(classes.loans, 'closing').neg(),
    equity: equityAt('closing'),
    income,
    directIncome: moved(classes.directIncome).neg(),
    directExpense: moved(classes.directExpense),
    netProfit: income.sub(expense),
    averageAssets: avg(classes.asset),
    averageEquity: equityAt('opening').add(equityAt('closing')).div(2),
    averageDebtors: avg(classes.receivable),
    averageCreditors: avg(classes.payable, -1),
    averageStock: avg(classes.stock),
    averageFixedAssets: avg(classes.fixedAssets),
    // What was bought on credit: everything credited to suppliers' accounts in the period.
    purchasesOnCredit: sumOf(classes.payable, f.credits),
  };
}

/** A ratio's value (2 decimals), or null with the reason when it cannot be worked out. */
export type RatioValue = { value: string | null; reason?: string };

const ratio = (top: Prisma.Decimal, bottom: Prisma.Decimal, what: string, percent = false): RatioValue =>
  bottom.lte(0) ? { value: null, reason: `No ${what}` } : { value: top.div(bottom).mul(percent ? 100 : 1).toFixed(2) };
const daysOf = (turnover: RatioValue, days: number, what: string): RatioValue =>
  turnover.value === null ? turnover : Number(turnover.value) <= 0 ? { value: null, reason: `No ${what}` } : { value: new Prisma.Decimal(days).div(turnover.value).toFixed(2) };

export function ratioValues(i: RatioInputs): Record<RatioKey, RatioValue> {
  const debtorTurnover = ratio(i.directIncome, i.averageDebtors, 'debtors');
  const creditorTurnover = ratio(i.purchasesOnCredit, i.averageCreditors, 'creditors');
  const inventoryTurnover = ratio(i.directExpense, i.averageStock, 'stock');
  return {
    CURRENT_RATIO: ratio(i.currentAssets, i.currentLiabilities, 'current liabilities'),
    QUICK_RATIO: ratio(i.currentAssets.sub(i.stock), i.currentLiabilities, 'current liabilities'),
    CASH_RATIO: ratio(i.cash, i.currentLiabilities, 'current liabilities'),
    DEBT_EQUITY: i.equity.lte(0) ? { value: null, reason: 'Equity is nil or negative' } : { value: i.loans.div(i.equity).toFixed(2) },
    GROSS_MARGIN: ratio(i.directIncome.sub(i.directExpense), i.directIncome, 'direct income', true),
    NET_MARGIN: ratio(i.netProfit, i.income, 'income', true),
    RETURN_ON_ASSETS: ratio(i.netProfit, i.averageAssets, 'assets', true),
    RETURN_ON_EQUITY: i.averageEquity.lte(0) ? { value: null, reason: 'Equity is nil or negative' } : { value: i.netProfit.div(i.averageEquity).mul(100).toFixed(2) },
    DEBTOR_TURNOVER: debtorTurnover,
    DEBTOR_DAYS: daysOf(debtorTurnover, i.days, 'sales'),
    CREDITOR_TURNOVER: creditorTurnover,
    CREDITOR_DAYS: daysOf(creditorTurnover, i.days, 'purchases'),
    INVENTORY_TURNOVER: inventoryTurnover,
    INVENTORY_DAYS: daysOf(inventoryTurnover, i.days, 'direct expenses'),
    FIXED_ASSET_TURNOVER: ratio(i.directIncome, i.averageFixedAssets, 'fixed assets'),
  };
}

/** A ledger line total within a period, by account and dimension: debits less credits. */
export type DimensionMovement = { accountId: string; shopId: string | null; costCenterId: string | null; amount: Prisma.Decimal.Value };

export type ProfitLine = { income: Prisma.Decimal; directExpense: Prisma.Decimal; indirectExpense: Prisma.Decimal };
export const emptyProfit = (): ProfitLine => ({ income: ZERO, directExpense: ZERO, indirectExpense: ZERO });

/** Adds a ledger line total to a dimension's income, direct expenses or indirect expenses. */
export function addToProfit(line: ProfitLine, classes: ChartClasses, movement: { accountId: string; amount: Prisma.Decimal.Value }): ProfitLine {
  const amount = new Prisma.Decimal(movement.amount);
  if (classes.income.has(movement.accountId)) return { ...line, income: line.income.sub(amount) };
  if (classes.directExpense.has(movement.accountId)) return { ...line, directExpense: line.directExpense.add(amount) };
  if (classes.expense.has(movement.accountId)) return { ...line, indirectExpense: line.indirectExpense.add(amount) };
  return line;
}

export const sumProfit = (a: ProfitLine, b: ProfitLine): ProfitLine => ({ income: a.income.add(b.income), directExpense: a.directExpense.add(b.directExpense), indirectExpense: a.indirectExpense.add(b.indirectExpense) });

/** A dimension's profit as a report row reads it. */
export function profitView(line: ProfitLine) {
  const grossProfit = line.income.sub(line.directExpense);
  const netProfit = grossProfit.sub(line.indirectExpense);
  return {
    income: line.income.toFixed(2),
    directExpense: line.directExpense.toFixed(2),
    grossProfit: grossProfit.toFixed(2),
    indirectExpense: line.indirectExpense.toFixed(2),
    netProfit: netProfit.toFixed(2),
    /** Net profit as a share of income; null without income. */
    netMargin: line.income.gt(0) ? netProfit.mul(100).div(line.income).toFixed(2) : null,
  };
}

export const isEmptyProfit = (line: ProfitLine) => line.income.eq(0) && line.directExpense.eq(0) && line.indirectExpense.eq(0);

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Splits [from, to] at fiscal year boundaries: one column per fiscal year, the first and last possibly part years.
 * Labelled "FY 2026-27" (with the dates when a part year).
 */
export function fiscalYearColumns(from: Date, to: Date, fiscalYearStartMonth: number, max: number): ReportColumn[] {
  const columns: ReportColumn[] = [];
  const startMonth = fiscalYearStartMonth - 1;
  let start = from;
  while (start.getTime() <= to.getTime()) {
    const fyStartYear = start.getUTCMonth() >= startMonth ? start.getUTCFullYear() : start.getUTCFullYear() - 1;
    const fyStart = new Date(Date.UTC(fyStartYear, startMonth, 1));
    const next = new Date(Date.UTC(fyStartYear + 1, startMonth, 1));
    const fyEnd = new Date(next.getTime() - 86_400_000);
    const end = fyEnd.getTime() < to.getTime() ? fyEnd : to;
    const name = startMonth === 0 ? `FY ${fyStartYear}` : `FY ${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, '0')}`;
    const whole = start.getTime() === fyStart.getTime() && end.getTime() === fyEnd.getTime();
    columns.push({ label: whole ? name : `${name} (${iso(start)} to ${iso(end)})`, from: iso(start), to: iso(end) });
    if (columns.length > max) break;
    start = next;
  }
  return columns;
}
