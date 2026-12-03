import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  businessDate,
  calendarDateIn,
  DEFAULT_FISCAL_YEAR_START_MONTH,
  DEFAULT_TIME_ZONE,
  fiscalYearOf,
  isValidTimeZone,
} from '../../../common/utils/business-date';
import { type DimensionFilter, GlBalancesService, NO_TOTALS } from './gl-balances.service';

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

@Injectable()
export class AccountingReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: GlBalancesService,
  ) {}

  /** The date range a report covers: the given dates, or the current fiscal year to date. */
  async range(companyId: string, from?: string, to?: string): Promise<{ from: Date; to: Date }> {
    const [settings, regional] = await Promise.all([
      this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { fiscalYearStartMonth: true } }),
      this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } }),
    ]);
    const timeZone = isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE;
    const today = businessDate(new Date(), timeZone);
    const fy = fiscalYearOf(calendarDateIn(new Date(), timeZone), settings?.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH);
    const start = from ? new Date(`${from}T00:00:00.000Z`) : fy.start;
    const end = to ? new Date(`${to}T00:00:00.000Z`) : today;
    if (end < start) throw new BadRequestException('The end date is before the start date');
    return { from: start, to: end };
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

  /** Every postable account with an opening balance or movement: opening, period debits and credits, closing. */
  async trialBalance(companyId: string, query: { from?: string; to?: string } & DimensionQuery): Promise<TrialBalance> {
    const { from, to } = await this.range(companyId, query.from, query.to);
    const dimension = await this.dimensionFilter(companyId, query);
    const [accounts, before, through] = await Promise.all([
      this.prisma.glAccount.findMany({
        where: { companyId, isGroup: false },
        select: { id: true, code: true, name: true, rootType: true, accountType: true, parentId: true },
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
      if (opening.eq(0) && debit.eq(0) && credit.eq(0)) continue;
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

  /** One account's lines in posting order, with its opening balance and a running balance. */
  async generalLedger(companyId: string, query: { accountId: string; from?: string; to?: string } & DimensionQuery) {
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

    const opening = await this.prisma.glEntry.aggregate({
      where: { companyId, accountId: account.id, postingDate: { lt: from }, ...tagged },
      _sum: { debit: true, credit: true },
    });
    let balance = (opening._sum.debit ?? ZERO).sub(opening._sum.credit ?? ZERO);
    const openingBalance = balance;

    const entries = await this.prisma.glEntry.findMany({
      where: { companyId, accountId: account.id, postingDate: { gte: from, lte: to }, ...tagged },
      orderBy: [{ postingDate: 'asc' }, { seq: 'asc' }],
      include: {
        voucher: { select: { id: true, reference: true, sourceType: true, sourceId: true, voucherType: true, description: true } },
        dimensions: { select: { dimensionId: true, valueId: true, value: { select: { code: true, name: true } } } },
      },
      take: 5000,
    });
    let debits = ZERO;
    let credits = ZERO;
    const lines: GeneralLedgerLine[] = entries.map((entry) => {
      balance = balance.add(entry.debit).sub(entry.credit);
      debits = debits.add(entry.debit);
      credits = credits.add(entry.credit);
      return {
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
      };
    });
    return {
      account: { id: account.id, code: account.code, name: account.name, rootType: account.rootType },
      from: iso(from),
      to: iso(to),
      dimension: dimension?.applied ?? null,
      openingBalance: openingBalance.toFixed(2),
      lines,
      totals: { debit: debits.toFixed(2), credit: credits.toFixed(2) },
      closingBalance: balance.toFixed(2),
      truncated: entries.length === 5000,
    };
  }
}
