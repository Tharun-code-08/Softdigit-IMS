import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AccountingReportsService } from '../reports/accounting-reports.service';
import { type AccountTotals, balanceOf, GlBalancesService, NO_TOTALS, withoutYearEnd } from '../reports/gl-balances.service';
import { addDays, type ChartAccount, type StatementSection, statementSection } from '../reports/statement-builders';
import { CompanyGroupsService, type GroupCompany } from './company-groups.service';
import { addTotals, buildGroupChart, companyList, subtractTotals, toGroupTotals, type UnmatchedAccount } from './consolidation-rules';

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const sum = (values: Prisma.Decimal[]) => values.reduce((a, b) => a.add(b), ZERO);

/** A group report column: one company, or (companyId null) the group as a whole. */
export type GroupColumn = { companyId: string | null; code: string | null; label: string };

type GroupHeader = {
  group: { id: string; name: string; baseCurrency: string };
  from: string;
  to: string;
  companies: GroupCompany[];
  /** Companies' accounts with amounts and no account of the parent's to join, each shown on its own row. */
  unmatched: UnmatchedAccount[];
  /** Amounts between the group's companies are still in (slice 10.2b removes them). */
  eliminations: false;
};

export type GroupTrialBalanceRow = {
  accountId: string;
  code: string;
  name: string;
  rootType: string;
  opening: { debit: string; credit: string };
  period: { debit: string; credit: string };
  closing: { debit: string; credit: string };
};

export type GroupTrialBalance = GroupHeader & {
  rows: GroupTrialBalanceRow[];
  totals: { opening: { debit: string; credit: string }; period: { debit: string; credit: string }; closing: { debit: string; credit: string } };
  balanced: boolean;
};

export type GroupProfitAndLoss = GroupHeader & { columns: GroupColumn[]; income: StatementSection; expense: StatementSection; netProfit: string[] };

export type GroupBalanceSheet = GroupHeader & {
  columns: GroupColumn[];
  asset: StatementSection;
  liability: StatementSection;
  equity: StatementSection;
  provisionalProfit: string[];
  totalLiabilitiesAndEquity: string[];
  difference: string[];
};

type Loaded = { header: Omit<GroupHeader, 'unmatched'>; accounts: ChartAccount[]; unmatched: Map<string, UnmatchedAccount>; members: { company: GroupCompany; map: Map<string, string> }[] };

function sides(balance: Prisma.Decimal) {
  return balance.gte(0) ? { debit: balance, credit: ZERO } : { debit: ZERO, credit: balance.neg() };
}

/**
 * Consolidated trial balance, profit and loss and balance sheet for the group the company owns (accounting roadmap 2,
 * slice 10.2a). Each company's figures are read by the same balance code its own reports use, run as that company
 * (so database row security still keeps companies apart), then joined on the group chart and added up. The person
 * must be able to read reports in every company of the group, else nothing is shown.
 */
@Injectable()
export class GroupReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly groups: CompanyGroupsService,
    private readonly reports: AccountingReportsService,
    private readonly balances: GlBalancesService,
    private readonly modules: ModuleAccessService,
  ) {}

  async trialBalance(user: RequestUser, companyId: string, query: { from?: string; to?: string }): Promise<GroupTrialBalance> {
    const loaded = await this.load(user, companyId, query);
    const { from, to } = loaded.header;
    const before = addTotals(await this.perCompany(loaded, (id) => this.balances.totalsThrough(id, addDays(new Date(`${from}T00:00:00.000Z`), -1))));
    const through = addTotals(await this.perCompany(loaded, (id) => this.balances.totalsThrough(id, new Date(`${to}T00:00:00.000Z`))));

    const total = { od: ZERO, oc: ZERO, pd: ZERO, pc: ZERO, cd: ZERO, cc: ZERO };
    const rows: GroupTrialBalanceRow[] = [];
    const used = new Set<string>();
    for (const account of [...loaded.accounts].filter((a) => !a.isGroup).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))) {
      const start = before.get(account.id) ?? NO_TOTALS;
      const end = through.get(account.id) ?? NO_TOTALS;
      const opening = start.debit.sub(start.credit);
      const debit = end.debit.sub(start.debit);
      const credit = end.credit.sub(start.credit);
      const closing = opening.add(debit).sub(credit);
      if (opening.eq(0) && debit.eq(0) && credit.eq(0)) continue;
      used.add(account.id);
      const o = sides(opening);
      const c = sides(closing);
      total.od = total.od.add(o.debit);
      total.oc = total.oc.add(o.credit);
      total.pd = total.pd.add(debit);
      total.pc = total.pc.add(credit);
      total.cd = total.cd.add(c.debit);
      total.cc = total.cc.add(c.credit);
      rows.push({
        accountId: account.id,
        code: account.code,
        name: account.name,
        rootType: account.rootType,
        opening: { debit: o.debit.toFixed(2), credit: o.credit.toFixed(2) },
        period: { debit: debit.toFixed(2), credit: credit.toFixed(2) },
        closing: { debit: c.debit.toFixed(2), credit: c.credit.toFixed(2) },
      });
    }
    return {
      ...loaded.header,
      unmatched: this.unmatchedUsed(loaded, used),
      rows,
      totals: {
        opening: { debit: total.od.toFixed(2), credit: total.oc.toFixed(2) },
        period: { debit: total.pd.toFixed(2), credit: total.pc.toFixed(2) },
        closing: { debit: total.cd.toFixed(2), credit: total.cc.toFixed(2) },
      },
      balanced: total.od.eq(total.oc) && total.pd.eq(total.pc) && total.cd.eq(total.cc),
    };
  }

  /** Profit and loss over the range: a column per company, then the group. Year-end closing entries are left out. */
  async profitAndLoss(user: RequestUser, companyId: string, query: { from?: string; to?: string }): Promise<GroupProfitAndLoss> {
    const loaded = await this.load(user, companyId, query);
    const from = new Date(`${loaded.header.from}T00:00:00.000Z`);
    const to = new Date(`${loaded.header.to}T00:00:00.000Z`);
    const movement = await this.perCompany(loaded, async (id) => {
      const [before, through, yearEnd] = await Promise.all([this.balances.totalsThrough(id, addDays(from, -1)), this.balances.totalsThrough(id, to), this.balances.yearEndTotals(id, from, to)]);
      return subtractTotals(withoutYearEnd(through, yearEnd), before);
    });
    const maps = [...movement, addTotals(movement)];
    const columns = this.columns(loaded);
    const income = statementSection(loaded.accounts, 'INCOME', columns.length, (id, c) => balanceOf(maps[c], id).neg());
    const expense = statementSection(loaded.accounts, 'EXPENSE', columns.length, (id, c) => balanceOf(maps[c], id));
    return {
      ...loaded.header,
      unmatched: this.unmatchedUsed(loaded, new Set([...income.rows, ...expense.rows].map((r) => r.accountId))),
      columns,
      income,
      expense,
      netProfit: columns.map((_, c) => new Prisma.Decimal(income.total[c]).sub(expense.total[c]).toFixed(2)),
    };
  }

  /** The position at the end date: a column per company, then the group. */
  async balanceSheet(user: RequestUser, companyId: string, query: { from?: string; to?: string }): Promise<GroupBalanceSheet> {
    const loaded = await this.load(user, companyId, query);
    const to = new Date(`${loaded.header.to}T00:00:00.000Z`);
    const per = await this.perCompany(loaded, (id) => this.balances.totalsThrough(id, to));
    const maps = [...per, addTotals(per)];
    const columns = this.columns(loaded);
    const balance = (id: string, c: number) => balanceOf(maps[c], id);
    const asset = statementSection(loaded.accounts, 'ASSET', columns.length, balance);
    const liability = statementSection(loaded.accounts, 'LIABILITY', columns.length, (id, c) => balance(id, c).neg());
    const equity = statementSection(loaded.accounts, 'EQUITY', columns.length, (id, c) => balance(id, c).neg());
    const pnlAccounts = loaded.accounts.filter((a) => !a.isGroup && (a.rootType === 'INCOME' || a.rootType === 'EXPENSE'));
    const provisional = columns.map((_, c) => sum(pnlAccounts.map((a) => balance(a.id, c))).neg());
    const totalLe = columns.map((_, c) => new Prisma.Decimal(liability.total[c]).add(equity.total[c]).add(provisional[c]));
    const shown = new Set([...asset.rows, ...liability.rows, ...equity.rows].map((r) => r.accountId));
    for (const a of pnlAccounts) if (maps[maps.length - 1].has(a.id) && !balance(a.id, columns.length - 1).eq(0)) shown.add(a.id);
    return {
      ...loaded.header,
      unmatched: this.unmatchedUsed(loaded, shown),
      columns,
      asset,
      liability,
      equity,
      provisionalProfit: provisional.map((p) => p.toFixed(2)),
      totalLiabilitiesAndEquity: totalLe.map((t) => t.toFixed(2)),
      difference: columns.map((_, c) => new Prisma.Decimal(asset.total[c]).sub(totalLe[c]).toFixed(2)),
    };
  }

  /**
   * The group, checked: the person may read reports in every company, each uses accounting with its books in the
   * group's currency. Then the date range (as the parent's own reports read it) and the group chart.
   */
  private async load(user: RequestUser, companyId: string, query: { from?: string; to?: string }): Promise<Loaded> {
    CompanyGroupsService.assertPerson(user);
    const group = await this.groups.view(companyId);
    if (!group) throw new NotFoundException('This company has no group yet');
    const others = group.members.filter((m) => !m.isParent);

    const access = await this.groups.asMemberOf(user, others.map((m) => m.companyId));
    const denied = others.filter((m) => {
      const as = access.get(m.companyId);
      return !as || !holdsPermission(as.permissions, 'accounting:report');
    });
    if (denied.length) {
      throw new ForbiddenException({ code: 'GROUP_REPORT_ACCESS', message: `You need the right to read accounting reports in every company of the group. Missing: ${companyList(denied)}` });
    }
    const off: GroupCompany[] = [];
    for (const m of others) if (!(await this.modules.isEnabled(m.companyId, null, 'accounting'))) off.push(m);
    if (off.length) throw new ConflictException({ code: 'GROUP_ACCOUNTING_OFF', message: `Accounting is not turned on in ${companyList(off)}` });
    const notSetUp = group.members.filter((m) => !m.baseCurrency);
    if (notSetUp.length) throw new ConflictException({ code: 'GROUP_BOOKS_NOT_SET_UP', message: `The books are not set up in ${companyList(notSetUp)}` });
    const otherCurrency = others.filter((m) => m.baseCurrency !== group.baseCurrency);
    if (otherCurrency.length) {
      throw new ConflictException({
        code: 'GROUP_CURRENCY_MISMATCH',
        message: `Every company of the group must keep its books in ${group.baseCurrency}: ${otherCurrency.map((m) => `${m.code} ${m.name} uses ${m.baseCurrency}`).join(', ')}`,
      });
    }

    const { from, to } = await this.reports.range(companyId, query.from, query.to);
    const charts = await Promise.all(
      group.members.map(async (m) => ({
        companyId: m.companyId,
        code: m.code,
        name: m.name,
        accounts: (await this.asCompany(m.companyId, () =>
          this.prisma.glAccount.findMany({
            where: { companyId: m.companyId },
            select: { id: true, code: true, name: true, parentId: true, rootType: true, accountType: true, isGroup: true, templateKey: true },
          }),
        )) as ChartAccount[],
      })),
    );
    const chart = buildGroupChart(charts[0], charts.slice(1));
    return {
      header: {
        group: { id: group.id, name: group.name, baseCurrency: group.baseCurrency! },
        from: iso(from),
        to: iso(to),
        companies: group.members.map(({ companyId: id, code, name, baseCurrency }) => ({ companyId: id, code, name, baseCurrency })),
        eliminations: false,
      },
      accounts: chart.accounts,
      unmatched: chart.unmatched,
      members: group.members.map((m) => ({ company: m, map: chart.accountMap.get(m.companyId)! })),
    };
  }

  /** `work` run as each company in turn (its own row security), its totals mapped onto the group chart. */
  private async perCompany(loaded: Loaded, work: (companyId: string) => Promise<Map<string, AccountTotals>>): Promise<Map<string, AccountTotals>[]> {
    const out: Map<string, AccountTotals>[] = [];
    for (const { company, map } of loaded.members) out.push(toGroupTotals(await this.asCompany(company.companyId, () => work(company.companyId)), map));
    return out;
  }

  private asCompany<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  }

  private columns(loaded: Loaded): GroupColumn[] {
    return [...loaded.members.map(({ company }) => ({ companyId: company.companyId, code: company.code, label: company.name })), { companyId: null, code: null, label: 'Group total' }];
  }

  private unmatchedUsed(loaded: Loaded, shown: Set<string>): UnmatchedAccount[] {
    return [...loaded.unmatched.entries()].filter(([id]) => shown.has(id)).map(([, u]) => u);
  }
}
