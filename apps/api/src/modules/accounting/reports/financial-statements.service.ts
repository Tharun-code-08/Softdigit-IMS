import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { DEFAULT_FISCAL_YEAR_START_MONTH } from '../../../common/utils/business-date';
import { type AppliedDimension, AccountingReportsService, type DimensionQuery } from './accounting-reports.service';
import { buildPnlByDimension, MAX_VALUE_COLUMNS, type PnlByDimensionColumn } from './pnl-by-dimension';
import { type AccountTotals, balanceOf, GlBalancesService, withoutYearEnd } from './gl-balances.service';
import {
  addDays,
  byAccountCode,
  cashFlowSections,
  type ChartAccount,
  MAX_COLUMNS,
  type Periodicity,
  periodColumns,
  type ReportColumn,
  type StatementSection,
  statementSection,
} from './statement-builders';

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
const sum = (values: Prisma.Decimal[]) => values.reduce((a, b) => a.add(b), ZERO);

export type StatementQuery = { from?: string; to?: string; periodicity?: Periodicity; shopId?: string } & DimensionQuery;

export type ProfitAndLoss = {
  from: string;
  to: string;
  periodicity: Periodicity;
  shopId: string | null;
  /** Only lines with this dimension value (slice 10.1a). */
  dimension: AppliedDimension | null;
  columns: ReportColumn[];
  income: StatementSection;
  expense: StatementSection;
  /** Income less expenses, per column. */
  netProfit: string[];
};

/** Profit and loss with one column per value of a dimension (slice 10.1a). */
export type ProfitAndLossByDimension = {
  from: string;
  to: string;
  shopId: string | null;
  dimension: { id: string; name: string };
  columns: PnlByDimensionColumn[];
  income: StatementSection;
  expense: StatementSection;
  netProfit: string[];
};

export type BalanceSheet = {
  from: string;
  to: string;
  periodicity: Periodicity;
  /** Each column is the position at the end of its period. */
  columns: ReportColumn[];
  asset: StatementSection;
  liability: StatementSection;
  equity: StatementSection;
  /** Profit not yet closed into equity (all income less all expenses to date), credit positive. */
  provisionalProfit: string[];
  totalLiabilitiesAndEquity: string[];
  /** Assets less liabilities, equity and provisional profit; zero when the books balance. */
  difference: string[];
};

export type CashFlowLine = { label: string; amount: string };
export type CashFlowSectionOut = { key: 'operating' | 'investing' | 'financing'; title: string; lines: CashFlowLine[]; total: string };
export type CashFlow = {
  from: string;
  to: string;
  sections: CashFlowSectionOut[];
  netChange: string;
  openingCash: string;
  closingCash: string;
  /** The three sections add up to the change in cash and bank balances. */
  reconciles: boolean;
};

/**
 * Profit and Loss, Balance Sheet and Cash Flow (indirect method), read from the
 * balance snapshots plus newer ledger lines.
 */
@Injectable()
export class FinancialStatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: AccountingReportsService,
    private readonly balances: GlBalancesService,
  ) {}

  private async setup(companyId: string, query: StatementQuery) {
    const [{ from, to }, settings, accounts] = await Promise.all([
      this.reports.range(companyId, query.from, query.to),
      this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { fiscalYearStartMonth: true } }),
      this.prisma.glAccount.findMany({
        where: { companyId },
        select: { id: true, code: true, name: true, parentId: true, rootType: true, accountType: true, isGroup: true, templateKey: true },
      }),
    ]);
    const periodicity = query.periodicity ?? 'YEARLY';
    const columns = periodColumns(from, to, periodicity, settings?.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH);
    if (columns.length > MAX_COLUMNS) throw new BadRequestException(`Choose a shorter range or a longer period: at most ${MAX_COLUMNS} columns`);
    return { from, to, periodicity, columns, accounts: accounts as ChartAccount[] };
  }

  async profitAndLoss(companyId: string, query: StatementQuery): Promise<ProfitAndLoss> {
    const { from, to, periodicity, columns, accounts } = await this.setup(companyId, query);
    if (query.shopId) {
      const shop = await this.prisma.shop.findFirst({ where: { id: query.shopId, companyId }, select: { id: true } });
      if (!shop) throw new BadRequestException('Shop not found');
    }
    const dimension = await this.reports.dimensionFilter(companyId, query);
    // Totals before the first column, then at the end of each column.
    const ends = [addDays(day(columns[0].from), -1), ...columns.map((c) => day(c.to))];
    const [totals, yearEnd] = await Promise.all([
      Promise.all(ends.map((end) => this.balances.totalsThrough(companyId, end, query.shopId, dimension?.filter))),
      // Year-end closing vouchers dated in each column are taken out: a closed year still shows its profit.
      Promise.all(columns.map((c) => this.balances.yearEndTotals(companyId, day(c.from), day(c.to), query.shopId, dimension?.filter))),
    ]);
    const movement = (accountId: string, c: number) => balanceOf(totals[c + 1], accountId).sub(balanceOf(totals[c], accountId)).sub(balanceOf(yearEnd[c], accountId));

    const income = statementSection(accounts, 'INCOME', columns.length, (id, c) => movement(id, c).neg());
    const expense = statementSection(accounts, 'EXPENSE', columns.length, (id, c) => movement(id, c));
    return {
      from: iso(from),
      to: iso(to),
      periodicity,
      shopId: query.shopId ?? null,
      dimension: dimension?.applied ?? null,
      columns,
      income,
      expense,
      netProfit: columns.map((_, c) => new Prisma.Decimal(income.total[c]).sub(expense.total[c]).toFixed(2)),
    };
  }

  /** Profit and loss over a range with one column per value of a dimension, one for no value, and the total. */
  async profitAndLossByDimension(companyId: string, query: { from?: string; to?: string; dimensionId: string; shopId?: string }): Promise<ProfitAndLossByDimension> {
    const [{ from, to }, dimension, accounts] = await Promise.all([
      this.reports.range(companyId, query.from, query.to),
      this.prisma.accountingDimension.findFirst({
        where: { id: query.dimensionId, companyId },
        select: { id: true, name: true, values: { select: { id: true, code: true, name: true } } },
      }),
      this.prisma.glAccount.findMany({
        where: { companyId },
        select: { id: true, code: true, name: true, parentId: true, rootType: true, accountType: true, isGroup: true, templateKey: true },
      }),
    ]);
    if (!dimension) throw new BadRequestException('Dimension not found');
    if (query.shopId) {
      const shop = await this.prisma.shop.findFirst({ where: { id: query.shopId, companyId }, select: { id: true } });
      if (!shop) throw new BadRequestException('Shop not found');
    }
    const movements = await this.balances.movementByDimension(companyId, from, to, dimension.id, query.shopId);
    const body = buildPnlByDimension(accounts as ChartAccount[], dimension.name, dimension.values, movements);
    if (!body) {
      throw new BadRequestException(`More than ${MAX_VALUE_COLUMNS} values of ${dimension.name} have amounts in this range. Choose a shorter range, or filter the profit and loss by one value`);
    }
    return { from: iso(from), to: iso(to), shopId: query.shopId ?? null, dimension: { id: dimension.id, name: dimension.name }, ...body };
  }

  async balanceSheet(companyId: string, query: StatementQuery): Promise<BalanceSheet> {
    const { from, to, periodicity, columns, accounts } = await this.setup(companyId, query);
    const totals = await Promise.all(columns.map((c) => this.balances.totalsThrough(companyId, day(c.to))));
    const balance = (accountId: string, c: number) => balanceOf(totals[c], accountId);

    const asset = statementSection(accounts, 'ASSET', columns.length, (id, c) => balance(id, c));
    const liability = statementSection(accounts, 'LIABILITY', columns.length, (id, c) => balance(id, c).neg());
    const equity = statementSection(accounts, 'EQUITY', columns.length, (id, c) => balance(id, c).neg());
    const pnlAccounts = accounts.filter((a) => !a.isGroup && (a.rootType === 'INCOME' || a.rootType === 'EXPENSE'));
    const provisional = columns.map((_, c) => sum(pnlAccounts.map((a) => balance(a.id, c))).neg());
    const totalLe = columns.map((_, c) => new Prisma.Decimal(liability.total[c]).add(equity.total[c]).add(provisional[c]));
    return {
      from: iso(from),
      to: iso(to),
      periodicity,
      columns,
      asset,
      liability,
      equity,
      provisionalProfit: provisional.map((p) => p.toFixed(2)),
      totalLiabilitiesAndEquity: totalLe.map((t) => t.toFixed(2)),
      difference: columns.map((_, c) => new Prisma.Decimal(asset.total[c]).sub(totalLe[c]).toFixed(2)),
    };
  }

  async cashFlow(companyId: string, query: { from?: string; to?: string }): Promise<CashFlow> {
    const { from, to, accounts } = await this.setup(companyId, { from: query.from, to: query.to, periodicity: 'YEARLY' });
    const [opening, closing, yearEnd] = await Promise.all([
      this.balances.totalsThrough(companyId, addDays(from, -1)),
      this.balances.totalsThrough(companyId, to),
      this.balances.yearEndTotals(companyId, from, to),
    ]);
    // A year-end closing within the range moves profit to equity: neither a profit nor a cash movement, so it is left out.
    return buildCashFlow(accounts, opening, withoutYearEnd(closing, yearEnd), iso(from), iso(to));
  }
}

/**
 * The indirect-method cash flow from opening and closing account totals: net
 * profit, then every other account's change with its sign turned to cash
 * (an asset that grew used cash; a liability that grew provided it). The lines
 * follow the chart's order (by account code), not the order the accounts were
 * read in: the database hands back rows in no fixed order, and a row that was
 * updated moves, so the same books could list their lines differently twice.
 */
export function buildCashFlow(
  accounts: ChartAccount[],
  opening: Map<string, AccountTotals>,
  closing: Map<string, AccountTotals>,
  from: string,
  to: string,
): CashFlow {
  const sections = cashFlowSections(accounts);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const change = (id: string) => balanceOf(closing, id).sub(balanceOf(opening, id));

  const lines: Record<'operating' | 'investing' | 'financing', Map<string, Prisma.Decimal>> = {
    operating: new Map(),
    investing: new Map(),
    financing: new Map(),
  };
  const add = (key: 'operating' | 'investing' | 'financing', label: string, amount: Prisma.Decimal) =>
    lines[key].set(label, (lines[key].get(label) ?? ZERO).add(amount));

  let netProfit = ZERO;
  let openingCash = ZERO;
  let closingCash = ZERO;
  for (const account of [...accounts].sort(byAccountCode)) {
    if (account.isGroup) continue;
    const section = sections.get(account.id)!;
    if (section === 'cash') {
      openingCash = openingCash.add(balanceOf(opening, account.id));
      closingCash = closingCash.add(balanceOf(closing, account.id));
      continue;
    }
    const cash = change(account.id).neg();
    if (cash.eq(0)) continue;
    if (account.rootType === 'INCOME' || account.rootType === 'EXPENSE') {
      netProfit = netProfit.add(cash);
    } else if (section === 'operating') {
      const parent = account.parentId ? byId.get(account.parentId) : undefined;
      add('operating', account.accountType === 'ACCUMULATED_DEPRECIATION' ? 'Depreciation' : `Net change in ${parent?.name ?? account.name}`, cash);
    } else {
      add(section, `Net change in ${account.name}`, cash);
    }
  }

  const out = (key: 'operating' | 'investing' | 'financing', title: string, first: CashFlowLine[] = []): CashFlowSectionOut => {
    const rest = [...lines[key]].filter(([, amount]) => !amount.eq(0)).map(([label, amount]) => ({ label, amount: amount.toFixed(2) }));
    const all = [...first, ...rest];
    return { key, title, lines: all, total: sum(all.map((l) => new Prisma.Decimal(l.amount))).toFixed(2) };
  };
  const result = [
    out('operating', 'Operating activities', [{ label: 'Net profit', amount: netProfit.toFixed(2) }]),
    out('investing', 'Investing activities'),
    out('financing', 'Financing activities'),
  ];
  const netChange = sum(result.map((s) => new Prisma.Decimal(s.total)));
  return {
    from,
    to,
    sections: result,
    netChange: netChange.toFixed(2),
    openingCash: openingCash.toFixed(2),
    closingCash: closingCash.toFixed(2),
    reconciles: netChange.eq(closingCash.sub(openingCash)),
  };
}
