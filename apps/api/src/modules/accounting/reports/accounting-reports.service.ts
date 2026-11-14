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

export type TrialBalance = {
  from: string;
  to: string;
  rows: TrialBalanceRow[];
  totals: { opening: { debit: string; credit: string }; period: { debit: string; credit: string }; closing: { debit: string; credit: string } };
  /** Debits equal credits in every column; false would mean the ledger is broken. */
  balanced: boolean;
};

export type GeneralLedgerLine = {
  entryId: string;
  voucherId: string;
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
};

@Injectable()
export class AccountingReportsService {
  constructor(private readonly prisma: PrismaService) {}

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

  /** Every postable account with an opening balance or movement: opening, period debits and credits, closing. */
  async trialBalance(companyId: string, query: { from?: string; to?: string }): Promise<TrialBalance> {
    const { from, to } = await this.range(companyId, query.from, query.to);
    const rows = await this.prisma.$queryRaw<
      { id: string; code: string; name: string; root_type: string; account_type: string | null; parent_id: string | null; opening: Prisma.Decimal; debit: Prisma.Decimal; credit: Prisma.Decimal }[]
    >(Prisma.sql`
      SELECT a.id, a.code, a.name, a.root_type::text, a.account_type::text, a.parent_id,
             coalesce(sum(CASE WHEN e.posting_date < ${from} THEN e.debit - e.credit END), 0) AS opening,
             coalesce(sum(CASE WHEN e.posting_date >= ${from} THEN e.debit END), 0) AS debit,
             coalesce(sum(CASE WHEN e.posting_date >= ${from} THEN e.credit END), 0) AS credit
      FROM gl_accounts a
      JOIN gl_entries e ON e.account_id = a.id AND e.company_id = a.company_id AND e.posting_date <= ${to}
      WHERE a.company_id = ${companyId}::uuid AND a.is_group = false
      GROUP BY a.id
      ORDER BY a.code`);

    const total = { od: ZERO, oc: ZERO, pd: ZERO, pc: ZERO, cd: ZERO, cc: ZERO };
    const out: TrialBalanceRow[] = [];
    for (const row of rows) {
      const opening = new Prisma.Decimal(row.opening);
      const debit = new Prisma.Decimal(row.debit);
      const credit = new Prisma.Decimal(row.credit);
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
        rootType: row.root_type,
        accountType: row.account_type,
        parentId: row.parent_id,
        opening: { debit: o.debit.toFixed(2), credit: o.credit.toFixed(2) },
        period: { debit: debit.toFixed(2), credit: credit.toFixed(2) },
        closing: { debit: c.debit.toFixed(2), credit: c.credit.toFixed(2) },
      });
    }
    return {
      from: iso(from),
      to: iso(to),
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
  async generalLedger(companyId: string, query: { accountId: string; from?: string; to?: string }) {
    const account = await this.prisma.glAccount.findFirst({
      where: { id: query.accountId, companyId },
      select: { id: true, code: true, name: true, rootType: true, isGroup: true },
    });
    if (!account) throw new NotFoundException('Account not found');
    if (account.isGroup) throw new BadRequestException('Choose an account, not a group');
    const { from, to } = await this.range(companyId, query.from, query.to);

    const opening = await this.prisma.glEntry.aggregate({
      where: { companyId, accountId: account.id, postingDate: { lt: from } },
      _sum: { debit: true, credit: true },
    });
    let balance = (opening._sum.debit ?? ZERO).sub(opening._sum.credit ?? ZERO);
    const openingBalance = balance;

    const entries = await this.prisma.glEntry.findMany({
      where: { companyId, accountId: account.id, postingDate: { gte: from, lte: to } },
      orderBy: [{ postingDate: 'asc' }, { seq: 'asc' }],
      include: { voucher: { select: { id: true, reference: true, sourceType: true, voucherType: true, description: true } } },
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
      };
    });
    return {
      account: { id: account.id, code: account.code, name: account.name, rootType: account.rootType },
      from: iso(from),
      to: iso(to),
      openingBalance: openingBalance.toFixed(2),
      lines,
      totals: { debit: debits.toFixed(2), credit: credits.toFixed(2) },
      closingBalance: balance.toFixed(2),
      truncated: entries.length === 5000,
    };
  }
}
