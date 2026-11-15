import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingPeriodStatus, AuditAction, GlRootType, GlVoucherType, JournalEntryStatus, PaymentEntryStatus, PeriodClosingStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { lockBooksConfig } from '../core/books-guards';
import { LedgerPostingService } from '../ledger/ledger-posting.service';
import { FiscalYearService } from './fiscal-year.service';
import { closingLines, type YearBalance } from './year-end';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const CLOSING_SOURCE = 'PERIOD_CLOSING';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Year-end closing (accounting roadmap slice 6.3, ERPNext's Period Closing Voucher): on a fiscal year's last day its
 * income and expense balances (by shop and cost center) are moved to an equity account, Retained Earnings by default,
 * and its periods closed for good. Years close in order, once ended, with nothing awaiting approval in them. A closed
 * year can be reopened (the closing reversed, its periods left locked) for late adjustments, and closed again.
 * The profit and loss and cash flow statements leave closing vouchers out, so a closed year still shows its profit.
 */
@Injectable()
export class YearEndService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerPostingService,
    private readonly fiscalYears: FiscalYearService,
    private readonly audit: AuditService,
  ) {}

  /** What closing the year would move where, what stops it now, and its closings so far. */
  async preview(companyId: string, fiscalYearId: string) {
    const fy = await this.year(this.prisma, companyId, fiscalYearId);
    const today = await this.today(companyId);
    const [balances, blockers, account, history] = await Promise.all([
      this.yearBalances(this.prisma, companyId, fy),
      fy.isClosed ? Promise.resolve([] as string[]) : this.blockers(this.prisma, companyId, fy, today),
      this.closingAccount(this.prisma, companyId).catch(() => null),
      this.prisma.periodClosingVoucher.findMany({
        where: { fiscalYearId: fy.id, companyId },
        orderBy: { sequence: 'asc' },
        include: { closingAccount: { select: { id: true, code: true, name: true } } },
      }),
    ]);
    const accounts = await this.prisma.glAccount.findMany({
      where: { id: { in: [...new Set(balances.map((b) => b.accountId))] } },
      select: { id: true, code: true, name: true, rootType: true },
    });
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const perAccount = new Map<string, Prisma.Decimal>();
    for (const b of balances) perAccount.set(b.accountId, (perAccount.get(b.accountId) ?? D(0)).add(D(b.debit)).sub(D(b.credit)));
    const rows = [...perAccount]
      .filter(([, balance]) => !balance.isZero())
      .map(([id, balance]) => {
        const a = byId.get(id)!;
        // Income shows as a positive amount when it is a credit balance; expense when it is a debit balance.
        return { accountId: id, code: a.code, name: a.name, rootType: a.rootType, amount: (a.rootType === GlRootType.INCOME ? balance.neg() : balance).toFixed(2) };
      })
      .sort((x, y) => x.code.localeCompare(y.code, undefined, { numeric: true }));
    const income = rows.filter((r) => r.rootType === GlRootType.INCOME).reduce((s, r) => s.add(D(r.amount)), D(0));
    const expense = rows.filter((r) => r.rootType === GlRootType.EXPENSE).reduce((s, r) => s.add(D(r.amount)), D(0));
    return {
      fiscalYear: { id: fy.id, label: fy.label, startDate: iso(fy.startDate), endDate: iso(fy.endDate), isClosed: fy.isClosed },
      ended: today > fy.endDate,
      blockers,
      closingAccount: account ? { id: account.id, code: account.code, name: account.name } : null,
      income: income.toFixed(2),
      expense: expense.toFixed(2),
      netProfit: income.sub(expense).toFixed(2),
      accounts: rows,
      history: history.map((h) => ({
        id: h.id,
        sequence: h.sequence,
        status: h.status,
        netProfit: D(h.netProfit).toFixed(2),
        closingAccount: h.closingAccount,
        voucherId: h.voucherId,
        remarks: h.remarks,
        closedAt: h.closedAt,
        reopenedAt: h.reopenedAt,
        reopenReason: h.reopenReason,
      })),
    };
  }

  /** Closes an ended fiscal year: the closing voucher on its last day, its periods closed, the next year made ready. */
  async close(user: RequestUser, companyId: string, fiscalYearId: string, dto: { closingAccountId?: string; remarks?: string }) {
    const today = await this.today(companyId);
    const result = await this.prisma.$transaction(
      async (tx) => {
        // Exclusive: no posting can land in the year while it closes.
        await lockBooksConfig(tx, companyId);
        const fy = await this.year(tx, companyId, fiscalYearId);
        if (fy.isClosed) throw new ConflictException(`Fiscal year ${fy.label} is already closed`);
        const blockers = await this.blockers(tx, companyId, fy, today);
        if (blockers.length) throw new BadRequestException(blockers.join(' '));
        const account = await this.closingAccount(tx, companyId, dto.closingAccountId);
        const { lines, netProfit } = closingLines(await this.yearBalances(tx, companyId, fy), account.id);
        const sequence = (await tx.periodClosingVoucher.count({ where: { fiscalYearId: fy.id } })) + 1;
        let voucherId: string | null = null;
        if (lines.length) {
          // The closing is dated the year's last day: that period takes it whether open or locked.
          await tx.accountingPeriod.updateMany({ where: { fiscalYearId: fy.id, endDate: fy.endDate }, data: { status: AccountingPeriodStatus.OPEN } });
          const { voucher } = await this.ledger.post(tx, {
            companyId,
            voucherType: GlVoucherType.PERIOD_CLOSING,
            sourceType: CLOSING_SOURCE,
            sourceId: fy.id,
            sourceEvent: `CLOSE:${sequence}`,
            postingDate: fy.endDate,
            reference: `FY ${fy.label}`,
            description: `Closing of fiscal year ${fy.label}: ${netProfit.gte(0) ? 'profit' : 'loss'} of ${netProfit.abs().toFixed(2)} to ${account.code} ${account.name}`,
            lines,
            createdById: user.id,
          });
          voucherId = voucher.id;
        }
        await tx.accountingPeriod.updateMany({ where: { fiscalYearId: fy.id }, data: { status: AccountingPeriodStatus.CLOSED, updatedById: user.id } });
        await tx.fiscalYear.update({ where: { id: fy.id }, data: { isClosed: true, updatedById: user.id } });
        const closing = await tx.periodClosingVoucher.create({
          data: { companyId, fiscalYearId: fy.id, sequence, closingAccountId: account.id, voucherId, netProfit, remarks: dto.remarks?.trim() || null, closedById: user.id },
        });
        await this.audit.logTenant(
          user,
          { action: AuditAction.POST, entityType: 'FISCAL_YEAR', entityId: fy.id, newValues: { closed: fy.label, netProfit: netProfit.toFixed(2), closingAccount: account.code, sequence } },
          tx,
        );
        return { closingId: closing.id };
      },
      { timeout: 60_000 },
    );
    // The following year must exist before anything is dated in it.
    await this.fiscalYears.ensureNext(companyId, today).catch(() => undefined);
    return { ...(await this.preview(companyId, fiscalYearId)), closingId: result.closingId };
  }

  /** Reopens a closed year for late adjustments: the closing reversed, its periods locked (open the ones you need). */
  async reopen(user: RequestUser, companyId: string, fiscalYearId: string, dto: { reason: string }) {
    await this.prisma.$transaction(
      async (tx) => {
        await lockBooksConfig(tx, companyId);
        const fy = await this.year(tx, companyId, fiscalYearId);
        if (!fy.isClosed) throw new BadRequestException(`Fiscal year ${fy.label} is not closed`);
        const later = await tx.fiscalYear.findFirst({ where: { companyId, isClosed: true, startDate: { gt: fy.startDate } }, orderBy: { startDate: 'desc' }, select: { label: true } });
        if (later) throw new BadRequestException(`Reopen fiscal year ${later.label} first`);
        const closing = await tx.periodClosingVoucher.findFirst({ where: { fiscalYearId: fy.id, status: PeriodClosingStatus.POSTED }, orderBy: { sequence: 'desc' } });
        let reversalVoucherId: string | null = null;
        if (closing?.voucherId) {
          await tx.accountingPeriod.updateMany({ where: { fiscalYearId: fy.id, endDate: fy.endDate }, data: { status: AccountingPeriodStatus.OPEN } });
          const { voucher } = await this.ledger.reverse(tx, { companyId, voucherId: closing.voucherId, postingDate: fy.endDate, description: `Reopening of fiscal year ${fy.label}: ${dto.reason.trim()}`, createdById: user.id });
          reversalVoucherId = voucher.id;
        }
        await tx.accountingPeriod.updateMany({ where: { fiscalYearId: fy.id }, data: { status: AccountingPeriodStatus.LOCKED, updatedById: user.id } });
        await tx.fiscalYear.update({ where: { id: fy.id }, data: { isClosed: false, updatedById: user.id } });
        if (closing) {
          await tx.periodClosingVoucher.update({
            where: { id: closing.id },
            data: { status: PeriodClosingStatus.REVERSED, reopenedAt: new Date(), reopenedById: user.id, reopenReason: dto.reason.trim().slice(0, 500), reversalVoucherId },
          });
        }
        await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'FISCAL_YEAR', entityId: fy.id, newValues: { reopened: fy.label, reason: dto.reason.trim() } }, tx);
      },
      { timeout: 60_000 },
    );
    return this.preview(companyId, fiscalYearId);
  }

  /** Locks every open period ending on or before the given one's end (a month-end close in one go). */
  async lockThrough(user: RequestUser, companyId: string, periodId: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockBooksConfig(tx, companyId);
      const period = await tx.accountingPeriod.findFirst({ where: { id: periodId, companyId }, select: { id: true, name: true, endDate: true } });
      if (!period) throw new NotFoundException('Accounting period not found');
      const { count } = await tx.accountingPeriod.updateMany({ where: { companyId, status: AccountingPeriodStatus.OPEN, endDate: { lte: period.endDate } }, data: { status: AccountingPeriodStatus.LOCKED, updatedById: user.id } });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'ACCOUNTING_PERIOD', entityId: period.id, newValues: { lockedThrough: period.name, locked: count } }, tx);
      return { locked: count, through: period.name };
    });
  }

  // ---------------------------------------------------------------- helpers

  private async year(db: Db, companyId: string, id: string) {
    const fy = await db.fiscalYear.findFirst({ where: { id, companyId } });
    if (!fy) throw new NotFoundException('Fiscal year not found');
    return fy;
  }

  /** Why the year cannot close now: not ended, an earlier year still open, documents in it awaiting approval. */
  private async blockers(db: Db, companyId: string, fy: { id: string; label: string; startDate: Date; endDate: Date }, today: Date) {
    const dated = { gte: fy.startDate, lte: fy.endDate };
    const [earlier, journals, payments] = await Promise.all([
      db.fiscalYear.findFirst({ where: { companyId, isClosed: false, startDate: { lt: fy.startDate } }, orderBy: { startDate: 'asc' }, select: { label: true } }),
      db.journalEntry.count({ where: { companyId, status: JournalEntryStatus.PENDING_APPROVAL, postingDate: dated } }),
      db.paymentEntry.count({ where: { companyId, status: PaymentEntryStatus.PENDING_APPROVAL, postingDate: dated } }),
    ]);
    const blockers: string[] = [];
    if (today <= fy.endDate) blockers.push(`Fiscal year ${fy.label} runs until ${iso(fy.endDate)}; close it after it ends.`);
    if (earlier) blockers.push(`Close fiscal year ${earlier.label} first.`);
    if (journals) blockers.push(`${plural(journals, 'journal entry', 'journal entries')} dated in the year ${journals === 1 ? 'waits' : 'wait'} for approval.`);
    if (payments) blockers.push(`${plural(payments, 'payment entry', 'payment entries')} dated in the year ${payments === 1 ? 'waits' : 'wait'} for approval.`);
    return blockers;
  }

  /** The equity account the year's profit goes to: the one chosen, else Retained Earnings. */
  private async closingAccount(db: Db, companyId: string, id?: string) {
    const account = await db.glAccount.findFirst({
      where: id ? { id, companyId } : { companyId, templateKey: 'retained_earnings' },
      select: { id: true, code: true, name: true, rootType: true, isGroup: true, isActive: true, isFrozen: true },
    });
    if (!account) throw id ? new NotFoundException('Account not found') : new BadRequestException('Choose the equity account the profit goes to');
    if (account.rootType !== GlRootType.EQUITY) throw new BadRequestException(`${account.code} ${account.name} is not an equity account`);
    if (account.isGroup) throw new BadRequestException(`${account.code} ${account.name} is a group; choose an account under it`);
    if (!account.isActive || account.isFrozen) throw new BadRequestException(`${account.code} ${account.name} is inactive or frozen`);
    return account;
  }

  /**
   * The year's income and expense totals per account, shop and cost center, without closing vouchers (earlier
   * closings and their reversals cancel out; leaving them out lets a closed year still show what it made).
   */
  private async yearBalances(db: Db, companyId: string, fy: { startDate: Date; endDate: Date }): Promise<YearBalance[]> {
    const rows = await db.$queryRaw<{ account_id: string; shop_id: string | null; cost_center_id: string | null; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>(Prisma.sql`
      SELECT e.account_id, e.shop_id, e.cost_center_id, sum(e.debit) AS debit, sum(e.credit) AS credit
      FROM gl_entries e
      JOIN gl_accounts a ON a.id = e.account_id
      JOIN gl_vouchers v ON v.id = e.voucher_id AND v.voucher_type <> 'PERIOD_CLOSING'
      WHERE e.company_id = ${companyId}::uuid
        AND e.posting_date BETWEEN ${iso(fy.startDate)}::date AND ${iso(fy.endDate)}::date
        AND a.root_type IN ('INCOME', 'EXPENSE')
      GROUP BY e.account_id, e.shop_id, e.cost_center_id
      HAVING sum(e.debit) <> sum(e.credit)
      ORDER BY e.account_id, e.shop_id NULLS FIRST, e.cost_center_id NULLS FIRST`);
    return rows.map((r) => ({ accountId: r.account_id, shopId: r.shop_id, costCenterId: r.cost_center_id, debit: r.debit, credit: r.credit }));
  }

  private async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
