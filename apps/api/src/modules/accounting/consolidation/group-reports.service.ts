import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { GlPartyType, Prisma } from '@prisma/client';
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
import { type CompanyRemovals, matchPairs, type MatchRow, negateTotals, netBalance, NO_REMOVALS, pairKey } from './eliminations';

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const sum = (values: Prisma.Decimal[]) => values.reduce((a, b) => a.add(b), ZERO);

/** A group report column: one company, what is taken out between the companies, or the group as a whole. */
export type GroupColumn = { kind: 'company' | 'removed' | 'total'; companyId: string | null; code: string | null; label: string };

type ReportQuery = { from?: string; to?: string; eliminate?: boolean };

type GroupHeader = {
  group: { id: string; name: string; baseCurrency: string };
  from: string;
  to: string;
  companies: GroupCompany[];
  /** Companies' accounts with amounts and no account of the parent's to join, each shown on its own row. */
  unmatched: UnmatchedAccount[];
  /** Amounts between the group's companies are taken out (slice 10.2b), through customers and suppliers linked to them. */
  eliminations: boolean;
  /** Customers and suppliers linked to another company of the group, across the companies. */
  linkedParties: number;
  /** Per pair of companies with a link: what each shows of the other, and the difference. */
  matching: MatchRow[];
};

export type GroupTrialBalanceRow = {
  /** 'difference': what was taken out between the companies did not match; the row keeps debits equal to credits. */
  kind?: 'difference';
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

export type GroupProfitAndLoss = GroupHeader & {
  columns: GroupColumn[];
  income: StatementSection;
  expense: StatementSection;
  /** Income taken out less expense taken out, put back so net profit stays as the companies' books show it; null with nothing taken out. */
  differenceBetweenCompanies: string[] | null;
  netProfit: string[];
};

export type GroupBalanceSheet = GroupHeader & {
  columns: GroupColumn[];
  asset: StatementSection;
  liability: StatementSection;
  equity: StatementSection;
  provisionalProfit: string[];
  /** Balances taken out that did not match between the companies, on the liabilities side so the totals still agree; null with nothing taken out. */
  differenceBetweenCompanies: string[] | null;
  totalLiabilitiesAndEquity: string[];
  difference: string[];
};

/** One company's customers and suppliers linked to other companies of the group: party id to that company. */
type PartyLinks = { customers: Map<string, string>; suppliers: Map<string, string> };

type Loaded = {
  header: Omit<GroupHeader, 'unmatched' | 'matching'>;
  accounts: ChartAccount[];
  unmatched: Map<string, UnmatchedAccount>;
  members: { company: GroupCompany; map: Map<string, string>; links: PartyLinks }[];
  /** Pairs of companies with a link either way. */
  linkedPairs: Set<string>;
};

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

  async trialBalance(user: RequestUser, companyId: string, query: ReportQuery): Promise<GroupTrialBalance> {
    const loaded = await this.load(user, companyId, query);
    const { from, to } = loaded.header;
    const dayBefore = addDays(new Date(`${from}T00:00:00.000Z`), -1);
    const end = new Date(`${to}T00:00:00.000Z`);
    let before = addTotals(await this.perCompany(loaded, (id) => this.balances.totalsThrough(id, dayBefore)));
    let through = addTotals(await this.perCompany(loaded, (id) => this.balances.totalsThrough(id, end)));
    let differenceRow: { opening: Prisma.Decimal; closing: Prisma.Decimal } | null = null;
    let matching: MatchRow[] = [];
    if (this.removing(loaded)) {
      const atStart = await this.balanceRemovals(loaded, dayBefore);
      const atEnd = await this.balanceRemovals(loaded, end);
      const startTotals = addTotals([...atStart.values()].map((r) => r.byAccount));
      const endTotals = addTotals([...atEnd.values()].map((r) => r.byAccount));
      before = addTotals([before, negateTotals(startTotals)]);
      through = addTotals([through, negateTotals(endTotals)]);
      const opening = netBalance(startTotals);
      const closing = netBalance(endTotals);
      if (!opening.eq(0) || !closing.eq(0)) differenceRow = { opening, closing };
      matching = this.matching(loaded, atEnd);
    }

    const total = { od: ZERO, oc: ZERO, pd: ZERO, pc: ZERO, cd: ZERO, cc: ZERO };
    const rows: GroupTrialBalanceRow[] = [];
    const used = new Set<string>();
    const add = (row: Omit<GroupTrialBalanceRow, 'opening' | 'period' | 'closing'>, opening: Prisma.Decimal, debit: Prisma.Decimal, credit: Prisma.Decimal) => {
      const closing = opening.add(debit).sub(credit);
      const o = sides(opening);
      const c = sides(closing);
      total.od = total.od.add(o.debit);
      total.oc = total.oc.add(o.credit);
      total.pd = total.pd.add(debit);
      total.pc = total.pc.add(credit);
      total.cd = total.cd.add(c.debit);
      total.cc = total.cc.add(c.credit);
      rows.push({
        ...row,
        opening: { debit: o.debit.toFixed(2), credit: o.credit.toFixed(2) },
        period: { debit: debit.toFixed(2), credit: credit.toFixed(2) },
        closing: { debit: c.debit.toFixed(2), credit: c.credit.toFixed(2) },
      });
    };
    for (const account of [...loaded.accounts].filter((a) => !a.isGroup).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))) {
      const start = before.get(account.id) ?? NO_TOTALS;
      const finish = through.get(account.id) ?? NO_TOTALS;
      const opening = start.debit.sub(start.credit);
      const debit = finish.debit.sub(start.debit);
      const credit = finish.credit.sub(start.credit);
      if (opening.eq(0) && debit.eq(0) && credit.eq(0)) continue;
      used.add(account.id);
      add({ accountId: account.id, code: account.code, name: account.name, rootType: account.rootType }, opening, debit, credit);
    }
    if (differenceRow) {
      // Taking out balances that did not match leaves debits and credits apart by what was taken out net; this row
      // carries it, so the trial balance still agrees and the difference shows.
      const movement = differenceRow.closing.sub(differenceRow.opening);
      add(
        { kind: 'difference', accountId: 'between-companies', code: '', name: 'Difference between group companies', rootType: 'EQUITY' },
        differenceRow.opening,
        movement.gte(0) ? movement : ZERO,
        movement.lt(0) ? movement.neg() : ZERO,
      );
    }
    return {
      ...loaded.header,
      unmatched: this.unmatchedUsed(loaded, used),
      matching,
      rows,
      totals: {
        opening: { debit: total.od.toFixed(2), credit: total.oc.toFixed(2) },
        period: { debit: total.pd.toFixed(2), credit: total.pc.toFixed(2) },
        closing: { debit: total.cd.toFixed(2), credit: total.cc.toFixed(2) },
      },
      balanced: total.od.eq(total.oc) && total.pd.eq(total.pc) && total.cd.eq(total.cc),
    };
  }

  /**
   * Profit and loss over the range: a column per company, what is taken out between them, then the group. Year-end
   * closing entries are left out. Taken out: income on sales to a linked customer and expense on bills from a linked
   * supplier (the lines of documents with that party). What one side took out and the other did not (goods bought into
   * stock, say, or a bill not yet entered) is put back on its own row, so the group's net profit is the companies' own.
   */
  async profitAndLoss(user: RequestUser, companyId: string, query: ReportQuery): Promise<GroupProfitAndLoss> {
    const loaded = await this.load(user, companyId, query);
    const from = new Date(`${loaded.header.from}T00:00:00.000Z`);
    const to = new Date(`${loaded.header.to}T00:00:00.000Z`);
    const movement = await this.perCompany(loaded, async (id) => {
      const [before, through, yearEnd] = await Promise.all([this.balances.totalsThrough(id, addDays(from, -1)), this.balances.totalsThrough(id, to), this.balances.yearEndTotals(id, from, to)]);
      return subtractTotals(withoutYearEnd(through, yearEnd), before);
    });
    const removing = this.removing(loaded);
    const removals = removing ? await this.incomeExpenseRemovals(loaded, from, to) : new Map<string, CompanyRemovals>();
    const removed = negateTotals(addTotals([...removals.values()].map((r) => r.byAccount)));
    const maps = removing ? [...movement, removed, addTotals([...movement, removed])] : [...movement, addTotals(movement)];
    const columns = this.columns(loaded);
    const income = statementSection(loaded.accounts, 'INCOME', columns.length, (id, c) => balanceOf(maps[c], id).neg());
    const expense = statementSection(loaded.accounts, 'EXPENSE', columns.length, (id, c) => balanceOf(maps[c], id));
    const own = columns.map((_, c) => new Prisma.Decimal(income.total[c]).sub(expense.total[c]));
    // Put back in the removed and group columns what was taken out unevenly; nothing in a company's own column.
    const putBack = removing ? own[columns.length - 2].neg() : ZERO;
    const difference = removing ? columns.map((col) => (col.kind === 'company' ? ZERO : putBack)) : null;
    return {
      ...loaded.header,
      unmatched: this.unmatchedUsed(loaded, new Set([...income.rows, ...expense.rows].map((r) => r.accountId))),
      matching: removing ? this.matching(loaded, removals) : [],
      columns,
      income,
      expense,
      differenceBetweenCompanies: difference ? difference.map((d) => d.toFixed(2)) : null,
      netProfit: columns.map((_, c) => own[c].add(difference ? difference[c] : ZERO).toFixed(2)),
    };
  }

  /**
   * The position at the end date: a column per company, what is taken out between them (the balances of linked
   * customers and suppliers), then the group.
   */
  async balanceSheet(user: RequestUser, companyId: string, query: ReportQuery): Promise<GroupBalanceSheet> {
    const loaded = await this.load(user, companyId, query);
    const to = new Date(`${loaded.header.to}T00:00:00.000Z`);
    const per = await this.perCompany(loaded, (id) => this.balances.totalsThrough(id, to));
    const removing = this.removing(loaded);
    const removals = removing ? await this.balanceRemovals(loaded, to) : new Map<string, CompanyRemovals>();
    const removed = negateTotals(addTotals([...removals.values()].map((r) => r.byAccount)));
    const maps = removing ? [...per, removed, addTotals([...per, removed])] : [...per, addTotals(per)];
    const columns = this.columns(loaded);
    const balance = (id: string, c: number) => balanceOf(maps[c], id);
    const asset = statementSection(loaded.accounts, 'ASSET', columns.length, balance);
    const liability = statementSection(loaded.accounts, 'LIABILITY', columns.length, (id, c) => balance(id, c).neg());
    const equity = statementSection(loaded.accounts, 'EQUITY', columns.length, (id, c) => balance(id, c).neg());
    const pnlAccounts = loaded.accounts.filter((a) => !a.isGroup && (a.rootType === 'INCOME' || a.rootType === 'EXPENSE'));
    const provisional = columns.map((_, c) => sum(pnlAccounts.map((a) => balance(a.id, c))).neg());
    let totalLe = columns.map((_, c) => new Prisma.Decimal(liability.total[c]).add(equity.total[c]).add(provisional[c]));
    let differenceBetweenCompanies: Prisma.Decimal[] | null = null;
    if (removing) {
      // What was taken out on the assets side less the liabilities side: zero when the companies agree.
      const r = columns.length - 2;
      const gap = new Prisma.Decimal(asset.total[r]).sub(totalLe[r]);
      differenceBetweenCompanies = columns.map((col) => (col.kind === 'company' ? ZERO : gap));
      totalLe = totalLe.map((t, c) => t.add(differenceBetweenCompanies![c]));
    }
    const shown = new Set([...asset.rows, ...liability.rows, ...equity.rows].map((r) => r.accountId));
    const totalMap = maps[maps.length - 1];
    for (const a of pnlAccounts) if (totalMap.has(a.id) && !balance(a.id, columns.length - 1).eq(0)) shown.add(a.id);
    return {
      ...loaded.header,
      unmatched: this.unmatchedUsed(loaded, shown),
      matching: removing ? this.matching(loaded, removals) : [],
      columns,
      asset,
      liability,
      equity,
      provisionalProfit: provisional.map((p) => p.toFixed(2)),
      differenceBetweenCompanies: differenceBetweenCompanies ? differenceBetweenCompanies.map((d) => d.toFixed(2)) : null,
      totalLiabilitiesAndEquity: totalLe.map((t) => t.toFixed(2)),
      difference: columns.map((_, c) => new Prisma.Decimal(asset.total[c]).sub(totalLe[c]).toFixed(2)),
    };
  }

  /**
   * The group, checked: the person may read reports in every company, each uses accounting with its books in the
   * group's currency. Then the date range (as the parent's own reports read it) and the group chart.
   */
  private async load(user: RequestUser, companyId: string, query: ReportQuery): Promise<Loaded> {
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
    const eliminations = query.eliminate !== false;
    const groupIds = new Set(group.members.map((m) => m.companyId));
    const links = new Map<string, PartyLinks>();
    for (const m of group.members) links.set(m.companyId, eliminations ? await this.asCompany(m.companyId, () => this.partyLinks(m.companyId, groupIds)) : { customers: new Map(), suppliers: new Map() });
    const linkedPairs = new Set<string>();
    let linkedParties = 0;
    for (const [id, l] of links) {
      for (const other of [...l.customers.values(), ...l.suppliers.values()]) linkedPairs.add(pairKey(id, other));
      linkedParties += l.customers.size + l.suppliers.size;
    }
    return {
      header: {
        group: { id: group.id, name: group.name, baseCurrency: group.baseCurrency! },
        from: iso(from),
        to: iso(to),
        companies: group.members.map(({ companyId: id, code, name, baseCurrency }) => ({ companyId: id, code, name, baseCurrency })),
        eliminations,
        linkedParties,
      },
      accounts: chart.accounts,
      unmatched: chart.unmatched,
      members: group.members.map((m) => ({ company: m, map: chart.accountMap.get(m.companyId)!, links: links.get(m.companyId)! })),
      linkedPairs,
    };
  }

  /** The company's customers and suppliers linked to another company that is in the group now (other links are ignored). */
  private async partyLinks(companyId: string, groupIds: Set<string>): Promise<PartyLinks> {
    const others = [...groupIds].filter((id) => id !== companyId);
    if (!others.length) return { customers: new Map(), suppliers: new Map() };
    const [customers, suppliers] = await Promise.all([
      this.prisma.customer.findMany({ where: { shop: { companyId }, groupCompanyId: { in: others } }, select: { id: true, groupCompanyId: true } }),
      // A deleted supplier's ledger lines are still there to take out.
      this.prisma.supplier.findMany({ where: { companyId, groupCompanyId: { in: others } }, select: { id: true, groupCompanyId: true } }),
    ]);
    return { customers: new Map(customers.map((c) => [c.id, c.groupCompanyId!])), suppliers: new Map(suppliers.map((s) => [s.id, s.groupCompanyId!])) };
  }

  /** Removing is on and some company has a linked party. */
  private removing(loaded: Loaded): boolean {
    return loaded.header.eliminations && loaded.header.linkedParties > 0;
  }

  /**
   * Per company, as that company: the balances through `through` of its ledger lines with linked customers and
   * suppliers (their receivable, payable and advance lines), per account on the group chart and per other company.
   */
  private async balanceRemovals(loaded: Loaded, through: Date): Promise<Map<string, CompanyRemovals>> {
    const out = new Map<string, CompanyRemovals>();
    for (const { company, map, links } of loaded.members) {
      const or = partyFilter(links);
      if (!or.length) {
        out.set(company.companyId, NO_REMOVALS);
        continue;
      }
      const rows = await this.asCompany(company.companyId, () =>
        this.prisma.glEntry.groupBy({
          by: ['accountId', 'partyType', 'partyId'],
          where: { companyId: company.companyId, postingDate: { lte: through }, OR: or },
          _sum: { debit: true, credit: true },
        }),
      );
      out.set(company.companyId, removalsOf(rows.map((r) => ({ accountId: r.accountId, partyType: r.partyType!, partyId: r.partyId!, debit: r._sum.debit ?? ZERO, credit: r._sum.credit ?? ZERO })), links, map));
    }
    return out;
  }

  /**
   * Per company, as that company: income lines of documents with a linked customer and expense lines of documents
   * with a linked supplier, posted in the range (year-end closing left out), per account on the group chart and per
   * other company (income less expense).
   */
  private async incomeExpenseRemovals(loaded: Loaded, from: Date, to: Date): Promise<Map<string, CompanyRemovals>> {
    const out = new Map<string, CompanyRemovals>();
    for (const { company, map, links } of loaded.members) {
      if (!links.customers.size && !links.suppliers.size) {
        out.set(company.companyId, NO_REMOVALS);
        continue;
      }
      const customers = [...links.customers.keys()];
      const suppliers = [...links.suppliers.keys()];
      const rows = await this.asCompany(company.companyId, () =>
        this.prisma.$queryRaw<{ account_id: string; party_type: GlPartyType; party_id: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>(Prisma.sql`
          WITH linked AS (
            -- One linked party per document and side; a document naming two group companies counts for the first.
            SELECT DISTINCT ON (p.voucher_id, p.party_type) p.voucher_id, p.party_type, p.party_id
            FROM gl_entries p
            WHERE p.company_id = ${company.companyId}::uuid
              AND p.posting_date BETWEEN ${iso(from)}::date AND ${iso(to)}::date
              AND ((p.party_type = 'CUSTOMER' AND p.party_id = ANY(${customers}::uuid[]))
                OR (p.party_type = 'SUPPLIER' AND p.party_id = ANY(${suppliers}::uuid[])))
            ORDER BY p.voucher_id, p.party_type, p.party_id
          )
          SELECT e.account_id, l.party_type, l.party_id, sum(e.debit) AS debit, sum(e.credit) AS credit
          FROM linked l
          JOIN gl_vouchers v ON v.id = l.voucher_id AND v.voucher_type <> 'PERIOD_CLOSING'
          JOIN gl_entries e ON e.voucher_id = l.voucher_id AND e.company_id = ${company.companyId}::uuid
          JOIN gl_accounts a ON a.id = e.account_id
          WHERE (l.party_type = 'CUSTOMER' AND a.root_type = 'INCOME') OR (l.party_type = 'SUPPLIER' AND a.root_type = 'EXPENSE')
          GROUP BY e.account_id, l.party_type, l.party_id`),
      );
      // Per other company: income less expense, the way profit reads.
      out.set(
        company.companyId,
        removalsOf(
          rows.map((r) => ({ accountId: r.account_id, partyType: r.party_type, partyId: r.party_id, debit: new Prisma.Decimal(r.debit), credit: new Prisma.Decimal(r.credit) })),
          links,
          map,
          true,
        ),
      );
    }
    return out;
  }

  private matching(loaded: Loaded, removals: Map<string, CompanyRemovals>): MatchRow[] {
    return matchPairs(
      loaded.members.map(({ company }) => company),
      removals,
      loaded.linkedPairs,
    );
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
    return [
      ...loaded.members.map(({ company }) => ({ kind: 'company' as const, companyId: company.companyId, code: company.code, label: company.name })),
      ...(this.removing(loaded) ? [{ kind: 'removed' as const, companyId: null, code: null, label: 'Between group companies' }] : []),
      { kind: 'total' as const, companyId: null, code: null, label: 'Group total' },
    ];
  }

  private unmatchedUsed(loaded: Loaded, shown: Set<string>): UnmatchedAccount[] {
    return [...loaded.unmatched.entries()].filter(([id]) => shown.has(id)).map(([, u]) => u);
  }
}

/** The ledger filter for a company's linked customers and suppliers. */
function partyFilter(links: PartyLinks): Prisma.GlEntryWhereInput[] {
  const or: Prisma.GlEntryWhereInput[] = [];
  if (links.customers.size) or.push({ partyType: GlPartyType.CUSTOMER, partyId: { in: [...links.customers.keys()] } });
  if (links.suppliers.size) or.push({ partyType: GlPartyType.SUPPLIER, partyId: { in: [...links.suppliers.keys()] } });
  return or;
}

/**
 * Lines with linked parties summed per group chart account and per other company. Per company the amount is the
 * debit balance, or (`asProfit`) credit less debit, the way income less expense reads.
 */
function removalsOf(
  rows: { accountId: string; partyType: GlPartyType; partyId: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[],
  links: PartyLinks,
  accountMap: Map<string, string>,
  asProfit = false,
): CompanyRemovals {
  const own = new Map<string, AccountTotals>();
  const byCounterparty = new Map<string, Prisma.Decimal>();
  for (const r of rows) {
    const other = (r.partyType === GlPartyType.CUSTOMER ? links.customers : links.suppliers).get(r.partyId);
    if (!other) continue;
    const t = own.get(r.accountId) ?? NO_TOTALS;
    own.set(r.accountId, { debit: t.debit.add(r.debit), credit: t.credit.add(r.credit) });
    const net = asProfit ? r.credit.sub(r.debit) : r.debit.sub(r.credit);
    byCounterparty.set(other, (byCounterparty.get(other) ?? ZERO).add(net));
  }
  return { byAccount: toGroupTotals(own, accountMap), byCounterparty };
}
