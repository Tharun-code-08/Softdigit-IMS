import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DEFAULT_FISCAL_YEAR_START_MONTH } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { reportCsvCell } from '../../reports/report-csv';
import { CostCenterMap } from '../budgets/budget-rules';
import { AccountingReportsService } from './accounting-reports.service';
import {
  addToProfit,
  classifyChart,
  emptyProfit,
  fiscalYearColumns,
  isEmptyProfit,
  type ProfitLine,
  profitView,
  type RatioInputs,
  ratioInputs,
  RATIOS,
  ratioValues,
  sumProfit,
} from './financial-analysis';
import { type AccountTotals, balanceOf, GlBalancesService, NO_TOTALS } from './gl-balances.service';
import { addDays, type ChartAccount, MAX_COLUMNS, type StatementSection, statementSection } from './statement-builders';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
const ZERO = new Prisma.Decimal(0);
const DAY_MS = 86_400_000;
/** Most fiscal years the ratios compare side by side. */
const MAX_YEARS = 5;
/** The column for ledger lines that name no shop (bank, loans, equity, closings). */
const NO_SHOP = 'NONE';

export type Dimension = 'SHOP' | 'COST_CENTER';
export type BranchStatementKind = 'PROFIT_AND_LOSS' | 'BALANCE_SHEET';

type MovementRow = { account_id: string; shop_id: string | null; cost_center_id: string | null; amount: Prisma.Decimal };

/**
 * Analysis read from the ledger (accounting roadmap 8.1a): financial ratios per fiscal year, profitability by shop or
 * cost center, and the profit and loss and balance sheet with a column for each shop.
 */
@Injectable()
export class FinancialAnalysisService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: AccountingReportsService,
    private readonly balances: GlBalancesService,
  ) {}

  // ---------------------------------------------------------------------------------------------------------------
  // Financial ratios

  /** The ratios for each fiscal year (or part year) in the range, with the figures behind them. */
  async ratios(companyId: string, query: { from?: string; to?: string }) {
    const { from, to } = await this.reports.range(companyId, query.from, query.to);
    const [settings, accounts] = await Promise.all([
      this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { fiscalYearStartMonth: true } }),
      this.chart(companyId),
    ]);
    const columns = fiscalYearColumns(from, to, settings?.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH, MAX_YEARS);
    if (columns.length > MAX_YEARS) throw new BadRequestException(`Choose at most ${MAX_YEARS} fiscal years`);
    const classes = classifyChart(accounts);
    const perColumn = await Promise.all(
      columns.map(async (column) => {
        const start = day(column.from);
        const end = day(column.to);
        const [before, through, yearEnd] = await Promise.all([
          this.balances.totalsThrough(companyId, addDays(start, -1)),
          this.balances.totalsThrough(companyId, end),
          this.balances.yearEndTotals(companyId, start, end),
        ]);
        const of = (totals: Map<string, AccountTotals>, id: string) => totals.get(id) ?? NO_TOTALS;
        const inputs = ratioInputs(
          classes,
          {
            opening: (id) => balanceOf(before, id),
            closing: (id) => balanceOf(through, id),
            debits: (id) => of(through, id).debit.sub(of(before, id).debit).sub(of(yearEnd, id).debit),
            credits: (id) => of(through, id).credit.sub(of(before, id).credit).sub(of(yearEnd, id).credit),
          },
          Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1,
        );
        return { inputs, values: ratioValues(inputs) };
      }),
    );
    return {
      from: iso(from),
      to: iso(to),
      columns,
      ratios: RATIOS.map((ratio) => ({ ...ratio, values: perColumn.map((c) => c.values[ratio.key]) })),
      /** The figures each column's ratios were worked out from. */
      inputs: perColumn.map((c) => inputsView(c.inputs)),
      /** Parts of the chart the ratios could not find (an account the template seeds was removed). */
      missing: [
        classes.currentAssets.size ? null : 'current assets (the group above Debtors)',
        classes.currentLiabilities.size ? null : 'current liabilities (the group above Creditors)',
        classes.loans.size ? null : 'loans (the group above Secured Loans)',
        classes.directIncome.size ? null : 'direct income (the group above Sales)',
        classes.directExpense.size ? null : 'direct expenses (the group above Cost of Goods Sold)',
      ].filter((m): m is string => m !== null),
    };
  }

  async ratiosCsv(companyId: string, query: { from?: string; to?: string }) {
    const report = await this.ratios(companyId, query);
    const header = ['Ratio', 'Formula', ...report.columns.map((c) => c.label)];
    const unit = { TIMES: '', PERCENT: ' %', DAYS: ' days' } as const;
    const rows = report.ratios.map((r) => [`${r.label}${unit[r.unit]}`, r.formula, ...r.values.map((v) => (v.value === null ? '' : Number(v.value)))]);
    return { filename: `financial-ratios-${report.from}-to-${report.to}.csv`, content: csv([header, ...rows]) };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Profitability

  /**
   * Income, direct and indirect expenses, gross and net profit for each shop or cost center over a range. A ledger line
   * counts under its own cost center, else its shop's, else the top one; under a shop by the shop it names.
   */
  async profitability(companyId: string, query: { from?: string; to?: string; dimension?: Dimension }) {
    const dimension = query.dimension ?? 'SHOP';
    const { from, to } = await this.reports.range(companyId, query.from, query.to);
    const [accounts, movements] = await Promise.all([this.chart(companyId), this.movements(companyId, from, to)]);
    const classes = classifyChart(accounts);
    let rows: { id: string | null; code: string | null; name: string; depth: number; isGroup: boolean; line: ProfitLine }[];

    if (dimension === 'SHOP') {
      const shops = await this.prisma.shop.findMany({ where: { companyId }, select: { id: true, shopName: true, shopNumber: true }, orderBy: { shopNumber: 'asc' } });
      const lines = new Map<string, ProfitLine>();
      for (const m of movements) {
        const key = m.shop_id ?? NO_SHOP;
        lines.set(key, addToProfit(lines.get(key) ?? emptyProfit(), classes, { accountId: m.account_id, amount: m.amount }));
      }
      rows = [
        ...shops.map((s) => ({ id: s.id, code: s.shopNumber, name: s.shopName, depth: 0, isGroup: false, line: lines.get(s.id) ?? emptyProfit() })),
        { id: null, code: null, name: 'Not assigned to a shop', depth: 0, isGroup: false, line: lines.get(NO_SHOP) ?? emptyProfit() },
      ].filter((r) => !isEmptyProfit(r.line) || r.id !== null);
    } else {
      const nodes = await this.prisma.costCenter.findMany({ where: { companyId }, select: { id: true, parentId: true, shopId: true, isGroup: true, code: true, name: true } });
      if (!nodes.length) throw new BadRequestException('The books have no cost centers');
      const map = new CostCenterMap(nodes);
      const own = new Map<string, ProfitLine>();
      for (const m of movements) {
        const cc = map.effective({ costCenterId: m.cost_center_id, shopId: m.shop_id }) ?? map.root!.id;
        own.set(cc, addToProfit(own.get(cc) ?? emptyProfit(), classes, { accountId: m.account_id, amount: m.amount }));
      }
      // The tree, depth first, each group carrying what is under it.
      const children = new Map<string | null, typeof nodes>();
      const ids = new Set(nodes.map((n) => n.id));
      for (const n of nodes) {
        const parent = n.parentId && ids.has(n.parentId) ? n.parentId : null;
        children.set(parent, [...(children.get(parent) ?? []), n]);
      }
      for (const list of children.values()) list.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
      rows = [];
      const visit = (node: (typeof nodes)[number], depth: number): ProfitLine => {
        const index = rows.length;
        rows.push({ id: node.id, code: node.code, name: node.name, depth, isGroup: node.isGroup, line: emptyProfit() });
        let line = own.get(node.id) ?? emptyProfit();
        for (const child of children.get(node.id) ?? []) line = sumProfit(line, visit(child, depth + 1));
        rows[index].line = line;
        return line;
      };
      for (const root of children.get(null) ?? []) visit(root, 0);
    }

    // The company's total: every shop (or every top cost center) once.
    const total = rows.filter((r) => r.depth === 0).reduce((sum, r) => sumProfit(sum, r.line), emptyProfit());
    return {
      from: iso(from),
      to: iso(to),
      dimension,
      rows: rows.map((r) => ({ id: r.id, code: r.code, name: r.name, depth: r.depth, isGroup: r.isGroup, ...profitView(r.line) })),
      total: profitView(total),
    };
  }

  async profitabilityCsv(companyId: string, query: { from?: string; to?: string; dimension?: Dimension }) {
    const report = await this.profitability(companyId, query);
    const header = [report.dimension === 'SHOP' ? 'Shop' : 'Cost center', 'Income', 'Direct expenses', 'Gross profit', 'Indirect expenses', 'Net profit', 'Net margin %'];
    const line = (name: string, r: ReturnType<typeof profitView>) => [name, Number(r.income), Number(r.directExpense), Number(r.grossProfit), Number(r.indirectExpense), Number(r.netProfit), r.netMargin === null ? '' : Number(r.netMargin)];
    const rows = report.rows.map((r) => line(`${'  '.repeat(r.depth)}${r.code ? `${r.code} ` : ''}${r.name}`, r));
    return { filename: `profitability-by-${report.dimension === 'SHOP' ? 'shop' : 'cost-center'}-${report.from}-to-${report.to}.csv`, content: csv([header, ...rows, line('Total', report.total)]) };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Statements by branch

  /**
   * The profit and loss over a range, or the balance sheet at its end, with a column for each shop that has lines, one
   * for lines that name no shop (bank, loans, equity…), and the total.
   */
  async branchStatement(companyId: string, query: { from?: string; to?: string; statement?: BranchStatementKind }) {
    const statement = query.statement ?? 'PROFIT_AND_LOSS';
    const { from, to } = await this.reports.range(companyId, query.from, query.to);
    const [accounts, shops, rows] = await Promise.all([
      this.chart(companyId),
      this.prisma.shop.findMany({ where: { companyId }, select: { id: true, shopName: true, shopNumber: true }, orderBy: { shopNumber: 'asc' } }),
      statement === 'PROFIT_AND_LOSS' ? this.movements(companyId, from, to) : this.balancesThrough(companyId, to),
    ]);
    const amounts = new Map<string, Prisma.Decimal>();
    const used = new Set<string>();
    // A profit and loss shows income and expense accounts only: other lines in the range must not add columns.
    const pnlAccounts = new Set(accounts.filter((a) => a.rootType === 'INCOME' || a.rootType === 'EXPENSE').map((a) => a.id));
    for (const r of statement === 'PROFIT_AND_LOSS' ? rows.filter((row) => pnlAccounts.has(row.account_id)) : rows) {
      const shop = r.shop_id ?? NO_SHOP;
      const key = `${r.account_id}:${shop}`;
      amounts.set(key, (amounts.get(key) ?? ZERO).add(r.amount));
      if (!new Prisma.Decimal(r.amount).eq(0)) used.add(shop);
    }
    const columns = [
      ...shops.filter((s) => used.has(s.id)).map((s) => ({ id: s.id as string | null, label: s.shopName })),
      ...(used.has(NO_SHOP) ? [{ id: null as string | null, label: 'Not assigned to a shop' }] : []),
    ];
    if (columns.length + 1 > MAX_COLUMNS) throw new BadRequestException(`At most ${MAX_COLUMNS - 1} shops can be shown side by side`);
    const width = columns.length + 1;
    /** A postable account's amount in a column (the last column is the total), debit positive. */
    const debitOf = (accountId: string, c: number) =>
      c === columns.length ? columns.reduce((sum, col) => sum.add(amounts.get(`${accountId}:${col.id ?? NO_SHOP}`) ?? ZERO), ZERO) : (amounts.get(`${accountId}:${columns[c].id ?? NO_SHOP}`) ?? ZERO);
    const section = (rootType: string, sign: 1 | -1): StatementSection => statementSection(accounts, rootType, width, (id, c) => debitOf(id, c).mul(sign));
    const headings = { columns: [...columns.map((c) => ({ shopId: c.id, label: c.label })), { shopId: null, label: 'Total', total: true }] };

    if (statement === 'PROFIT_AND_LOSS') {
      const income = section('INCOME', -1);
      const expense = section('EXPENSE', 1);
      return {
        statement,
        from: iso(from),
        to: iso(to),
        ...headings,
        sections: [
          { key: 'income', title: 'Income', ...income },
          { key: 'expense', title: 'Expenses', ...expense },
        ],
        netProfit: income.total.map((t, c) => new Prisma.Decimal(t).sub(expense.total[c]).toFixed(2)),
      };
    }
    const asset = section('ASSET', 1);
    const liability = section('LIABILITY', -1);
    const equity = section('EQUITY', -1);
    const pnl = accounts.filter((a) => !a.isGroup && (a.rootType === 'INCOME' || a.rootType === 'EXPENSE'));
    const provisional = Array.from({ length: width }, (_, c) => pnl.reduce((sum, a) => sum.add(debitOf(a.id, c)), ZERO).neg());
    return {
      statement,
      from: iso(from),
      to: iso(to),
      ...headings,
      sections: [
        { key: 'asset', title: 'Assets', ...asset },
        { key: 'liability', title: 'Liabilities', ...liability },
        { key: 'equity', title: 'Equity', ...equity },
      ],
      /** Profit not yet closed into equity, per column. */
      provisionalProfit: provisional.map((p) => p.toFixed(2)),
      /**
       * Assets less liabilities, equity and that profit. The total column is nil when the books balance; a shop's
       * column is not, since its money sits in company-wide bank accounts and its owners' funds in company-wide equity.
       */
      difference: asset.total.map((t, c) => new Prisma.Decimal(t).sub(liability.total[c]).sub(equity.total[c]).sub(provisional[c]).toFixed(2)),
    };
  }

  async branchStatementCsv(companyId: string, query: { from?: string; to?: string; statement?: BranchStatementKind }) {
    const report = await this.branchStatement(companyId, query);
    const header = ['Code', 'Account', ...report.columns.map((c) => c.label)];
    const lines: (string | number)[][] = [header];
    for (const s of report.sections) {
      lines.push(['', s.title.toUpperCase(), ...report.columns.map(() => '')]);
      for (const r of s.rows) lines.push([r.code, `${'  '.repeat(r.depth)}${r.name}`, ...r.amounts.map(Number)]);
      lines.push(['', `Total ${s.title.toLowerCase()}`, ...s.total.map(Number)]);
    }
    if ('netProfit' in report) lines.push(['', 'Net profit', ...report.netProfit.map(Number)]);
    else lines.push(['', 'Profit not yet closed', ...report.provisionalProfit.map(Number)]);
    const name = report.statement === 'PROFIT_AND_LOSS' ? `profit-and-loss-by-shop-${report.from}-to-${report.to}` : `balance-sheet-by-shop-${report.to}`;
    return { filename: `${name}.csv`, content: csv(lines) };
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async chart(companyId: string): Promise<ChartAccount[]> {
    return this.prisma.glAccount.findMany({ where: { companyId }, select: { id: true, code: true, name: true, parentId: true, rootType: true, accountType: true, isGroup: true, templateKey: true } }) as Promise<ChartAccount[]>;
  }

  /** Debits less credits per account, shop and cost center within the range; year-end closings (and their reversals) left out. */
  private movements(companyId: string, from: Date, to: Date): Promise<MovementRow[]> {
    return this.prisma.$queryRaw<MovementRow[]>(Prisma.sql`
      SELECT e.account_id, e.shop_id, e.cost_center_id, sum(e.debit - e.credit) AS amount
      FROM gl_entries e
      JOIN gl_vouchers v ON v.id = e.voucher_id
      WHERE e.company_id = ${companyId}::uuid
        AND e.posting_date BETWEEN ${iso(from)}::date AND ${iso(to)}::date
        AND v.voucher_type <> 'PERIOD_CLOSING'
      GROUP BY 1, 2, 3`);
  }

  /** Debit-positive balances per account and shop at the end of a day, everything included (as on the balance sheet). */
  private balancesThrough(companyId: string, through: Date): Promise<MovementRow[]> {
    return this.prisma.$queryRaw<MovementRow[]>(Prisma.sql`
      SELECT e.account_id, e.shop_id, NULL::uuid AS cost_center_id, sum(e.debit - e.credit) AS amount
      FROM gl_entries e
      WHERE e.company_id = ${companyId}::uuid AND e.posting_date <= ${iso(through)}::date
      GROUP BY 1, 2`);
  }
}

const csv = (lines: (string | number)[][]) => `${lines.map((line) => line.map((cell) => reportCsvCell(cell)).join(',')).join('\n')}\n`;

function inputsView(i: RatioInputs) {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(i)) out[key] = typeof value === 'number' ? value : value.toFixed(2);
  return out;
}
