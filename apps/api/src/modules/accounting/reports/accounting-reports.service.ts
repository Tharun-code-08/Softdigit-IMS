import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { GlAccountType, Prisma } from '@prisma/client';
import { clampTake } from '../../../common/utils/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { type DimensionFilter, GlBalancesService, NO_TOTALS } from './gl-balances.service';
import { reportRange } from './report-range';

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** A signed balance (debit positive) as the two columns accountants read. */
function sides(balance: Prisma.Decimal) {
  return balance.gte(0) ? { debit: balance, credit: ZERO } : { debit: ZERO, credit: balance.neg() };
}

export type TrialBalanceRow = {
  accountId: string;
  code: string;
  name: string;
  rootType: string;
  accountType: string | null;
  parentId: string | null;
  opening: { debit: string; credit: string };
  period: { debit: string; credit: string };
  closing: { debit: string; credit: string };
};

/** A report's dimension filter as asked for (slice 10.1a): a value id, or 'none' for lines with no value. */
export type DimensionQuery = { dimensionId?: string; dimensionValue?: string };
/** The filter a report applied, named for the page. */
export type AppliedDimension = { id: string; name: string; valueId: string | null; valueLabel: string };

export type TrialBalance = {
  from: string;
  to: string;
  /** Only lines with this dimension value; such a trial balance need not balance. */
  dimension: AppliedDimension | null;
  rows: TrialBalanceRow[];
  totals: { opening: { debit: string; credit: string }; period: { debit: string; credit: string }; closing: { debit: string; credit: string } };
  /** Debits equal credits in every column; false would mean the ledger is broken. */
  balanced: boolean;
};

export type GeneralLedgerLine = {
  entryId: string;
  voucherId: string;
  /** The document that posted the line (apps plan S10), opened with documentPath(sourceType, sourceId). */
  sourceId: string;
  postingDate: string;
  reference: string | null;
  sourceType: string;
  voucherType: string;
  description: string | null;
  remarks: string | null;
  shopId: string | null;
  partyType: string | null;
  partyId: string | null;
  debit: string;
  credit: string;
  /** Running balance after this line, debit positive. */
  balance: string;
  /** The line's dimension values (slice 10.1a). */
  dimensions: { dimensionId: string; valueId: string; code: string; name: string }[];
};

const LINE_PARTS = {
  voucher: { select: { id: true, reference: true, sourceType: true, sourceId: true, voucherType: true, description: true } },
  dimensions: { select: { dimensionId: true, valueId: true, value: { select: { code: true, name: true } } } },
} satisfies Prisma.GlEntryInclude;

/** The debits and the credits of these lines, added up by the database. */
async function sumsOf(db: Pick<Prisma.TransactionClient, 'glEntry'>, where: Prisma.GlEntryWhereInput) {
  const { _sum } = await db.glEntry.aggregate({ where, _sum: { debit: true, credit: true } });
  return { debit: _sum.debit ?? ZERO, credit: _sum.credit ?? ZERO };
}

/** One line as the general ledger gives it; `balance` is that of the account after it. */
const ledgerLine = (entry: Prisma.GlEntryGetPayload<{ include: typeof LINE_PARTS }>, balance: Prisma.Decimal): GeneralLedgerLine => ({
  entryId: entry.id,
  voucherId: entry.voucherId,
  sourceId: entry.voucher.sourceId,
  postingDate: iso(entry.postingDate),
  reference: entry.voucher.reference,
  sourceType: entry.voucher.sourceType,
  voucherType: entry.voucher.voucherType,
  description: entry.voucher.description,
  remarks: entry.remarks,
  shopId: entry.shopId,
  partyType: entry.partyType,
  partyId: entry.partyId,
  debit: entry.debit.toFixed(2),
  credit: entry.credit.toFixed(2),
  balance: balance.toFixed(2),
  dimensions: entry.dimensions.map((d) => ({ dimensionId: d.dimensionId, valueId: d.valueId, code: d.value.code, name: d.value.name })),
});

@Injectable()
export class AccountingReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: GlBalancesService,
  ) {}

  /** The date range a report covers: the given dates, or the current fiscal year to date. */
  async range(companyId: string, from?: string, to?: string): Promise<{ from: Date; to: Date }> {
    return reportRange(this.prisma, companyId, from, to);
  }

  /**
   * The dimension filter a report asked for, checked against the company's dimensions: both parts or neither, the
   * value one of the dimension's or 'none'.
   */
  async dimensionFilter(companyId: string, query: DimensionQuery): Promise<{ filter: DimensionFilter; applied: AppliedDimension } | null> {
    if (!query.dimensionId && !query.dimensionValue) return null;
    if (!query.dimensionId || !query.dimensionValue) throw new BadRequestException('Choose both a dimension and its value');
    const dimension = await this.prisma.accountingDimension.findFirst({ where: { id: query.dimensionId, companyId }, select: { id: true, name: true } });
    if (!dimension) throw new BadRequestException('Dimension not found');
    if (query.dimensionValue === 'none') {
      return { filter: { dimensionId: dimension.id, valueId: null }, applied: { id: dimension.id, name: dimension.name, valueId: null, valueLabel: `No ${dimension.name}` } };
    }
    const value = await this.prisma.accountingDimensionValue.findFirst({ where: { id: query.dimensionValue, dimensionId: dimension.id, companyId }, select: { id: true, code: true, name: true } });
    if (!value) throw new BadRequestException(`That is not one of the values of ${dimension.name}`);
    return { filter: { dimensionId: dimension.id, valueId: value.id }, applied: { id: dimension.id, name: dimension.name, valueId: value.id, valueLabel: `${value.code} ${value.name}` } };
  }

  /**
   * Every postable account with an opening balance or movement: opening, period debits and credits, closing. `cashAtZero`: also
   * a cash or bank account in use with neither, once something was posted to it: a drawer that was emptied is still one of the accounts.
   */
  async trialBalance(companyId: string, query: { from?: string; to?: string; cashAtZero?: boolean } & DimensionQuery): Promise<TrialBalance> {
    const { from, to } = await this.range(companyId, query.from, query.to);
    const dimension = await this.dimensionFilter(companyId, query);
    const [accounts, before, through] = await Promise.all([
      this.prisma.glAccount.findMany({
        where: { companyId, isGroup: false },
        select: { id: true, code: true, name: true, rootType: true, accountType: true, parentId: true, isActive: true },
        orderBy: { code: 'asc' },
      }),
      this.balances.totalsThrough(companyId, new Date(from.getTime() - 86_400_000), undefined, dimension?.filter),
      this.balances.totalsThrough(companyId, to, undefined, dimension?.filter),
    ]);

    const total = { od: ZERO, oc: ZERO, pd: ZERO, pc: ZERO, cd: ZERO, cc: ZERO };
    const out: TrialBalanceRow[] = [];
    for (const row of accounts) {
      const start = before.get(row.id) ?? NO_TOTALS;
      const end = through.get(row.id) ?? NO_TOTALS;
      const opening = start.debit.sub(start.credit);
      const debit = end.debit.sub(start.debit);
      const credit = end.credit.sub(start.credit);
      const closing = opening.add(debit).sub(credit);
      const isKept = query.cashAtZero === true && row.isActive && (row.accountType === GlAccountType.CASH || row.accountType === GlAccountType.BANK) && through.has(row.id);
      if (opening.eq(0) && debit.eq(0) && credit.eq(0) && !isKept) continue;
      const o = sides(opening);
      const c = sides(closing);
      total.od = total.od.add(o.debit);
      total.oc = total.oc.add(o.credit);
      total.pd = total.pd.add(debit);
      total.pc = total.pc.add(credit);
      total.cd = total.cd.add(c.debit);
      total.cc = total.cc.add(c.credit);
      out.push({
        accountId: row.id,
        code: row.code,
        name: row.name,
        rootType: row.rootType,
        accountType: row.accountType,
        parentId: row.parentId,
        opening: { debit: o.debit.toFixed(2), credit: o.credit.toFixed(2) },
        period: { debit: debit.toFixed(2), credit: credit.toFixed(2) },
        closing: { debit: c.debit.toFixed(2), credit: c.credit.toFixed(2) },
      });
    }
    return {
      from: iso(from),
      to: iso(to),
      dimension: dimension?.applied ?? null,
      rows: out,
      totals: {
        opening: { debit: total.od.toFixed(2), credit: total.oc.toFixed(2) },
        period: { debit: total.pd.toFixed(2), credit: total.pc.toFixed(2) },
        closing: { debit: total.cd.toFixed(2), credit: total.cc.toFixed(2) },
      },
      balanced: total.od.eq(total.oc) && total.pd.eq(total.pc) && total.cd.eq(total.cc),
    };
  }

  /** What both forms of the general ledger begin with: the account, the dates, the lines they mean and the balance before them. */
  private async ledgerOf(companyId: string, query: { accountId: string; from?: string; to?: string } & DimensionQuery) {
    const account = await this.prisma.glAccount.findFirst({
      where: { id: query.accountId, companyId },
      select: { id: true, code: true, name: true, rootType: true, isGroup: true },
    });
    if (!account) throw new NotFoundException('Account not found');
    if (account.isGroup) throw new BadRequestException('Choose an account, not a group');
    const { from, to } = await this.range(companyId, query.from, query.to);
    const dimension = await this.dimensionFilter(companyId, query);
    const tagged: Prisma.GlEntryWhereInput = !dimension
      ? {}
      : dimension.filter.valueId
        ? { dimensions: { some: { dimensionId: dimension.filter.dimensionId, valueId: dimension.filter.valueId } } }
        : { dimensions: { none: { dimensionId: dimension.filter.dimensionId } } };

    const opening = await sumsOf(this.prisma, { companyId, accountId: account.id, postingDate: { lt: from }, ...tagged });
    return {
      head: {
        account: { id: account.id, code: account.code, name: account.name, rootType: account.rootType },
        from: iso(from),
        to: iso(to),
        dimension: dimension?.applied ?? null,
      },
      openingBalance: opening.debit.sub(opening.credit),
      where: { companyId, accountId: account.id, postingDate: { gte: from, lte: to }, ...tagged } satisfies Prisma.GlEntryWhereInput,
    };
  }

  /** One account's lines in posting order, with its opening balance and a running balance. */
  async generalLedger(companyId: string, query: { accountId: string; from?: string; to?: string } & DimensionQuery) {
    const { head, openingBalance, where } = await this.ledgerOf(companyId, query);
    const entries = await this.prisma.glEntry.findMany({ where, orderBy: [{ postingDate: 'asc' }, { seq: 'asc' }], include: LINE_PARTS, take: 5000 });
    let balance = openingBalance;
    let debits = ZERO;
    let credits = ZERO;
    const lines: GeneralLedgerLine[] = entries.map((entry) => {
      balance = balance.add(entry.debit).sub(entry.credit);
      debits = debits.add(entry.debit);
      credits = credits.add(entry.credit);
      return ledgerLine(entry, balance);
    });
    return {
      ...head,
      openingBalance: openingBalance.toFixed(2),
      lines,
      totals: { debit: debits.toFixed(2), credit: credits.toFixed(2) },
      closingBalance: balance.toFixed(2),
      truncated: entries.length === 5000,
    };
  }

  /**
   * The same ledger page by page, newest line first. The two balances and the totals are those of the whole range, added up
   * by the database: an account with more lines than one answer holds still ends on its real balance.
   */
  async generalLedgerPage(companyId: string, query: { accountId: string; from?: string; to?: string; take?: number; cursor?: string } & DimensionQuery) {
    const take = clampTake(query.take);
    const { head, openingBalance, where } = await this.ledgerOf(companyId, query);
    const after = query.cursor ? await this.prisma.glEntry.findFirst({ where: { id: query.cursor, companyId, accountId: query.accountId }, select: { postingDate: true, seq: true } }) : null;
    if (query.cursor && !after) throw new BadRequestException('This page is not one of this account. Start again from the newest entry.');
    const older = after ? { ...where, OR: [{ postingDate: { lt: after.postingDate } }, { postingDate: after.postingDate, seq: { lt: after.seq } }] } : where;
    // One look at the ledger for all three: a sale that is posted in between would be in the lines and not in the sums.
    const { totals, left, rows } = await this.prisma.$transaction(
      async (tx) => {
        const all = await sumsOf(tx, where);
        return {
          totals: all,
          left: after ? await sumsOf(tx, older) : all,
          rows: await tx.glEntry.findMany({ where: older, orderBy: [{ postingDate: 'desc' }, { seq: 'desc' }], include: LINE_PARTS, take: take + 1 }),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const entries = rows.slice(0, take);
    // After the newest line of this page everything older is in the account; from there it goes down line by line.
    let balance = openingBalance.add(left.debit).sub(left.credit);
    const lines = entries.map((entry) => {
      const line = ledgerLine(entry, balance);
      balance = balance.sub(entry.debit).add(entry.credit);
      return line;
    });
    return {
      ...head,
      openingBalance: openingBalance.toFixed(2),
      lines,
      nextCursor: rows.length > take ? entries[entries.length - 1].id : null,
      totals: { debit: totals.debit.toFixed(2), credit: totals.credit.toFixed(2) },
      closingBalance: openingBalance.add(totals.debit).sub(totals.credit).toFixed(2),
    };
  }
}
