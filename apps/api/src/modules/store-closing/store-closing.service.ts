import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PosShiftStatus, Prisma, StoreClosingStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope } from '../../common/utils/shop-scope';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { shopToday } from '../../common/utils/tenant-today';
import { asMoney, roundMoney } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import type { CreateClosingDto, RejectClosingDto, SubmitClosingDto } from './dto/store-closing.dto';
import { cashPaidOutByDay, cashRefundsByDay, shopTakings, shopTakingsByDay, type Takings } from './day-takings';
import { isDayOpen, lockStoreDay } from './store-day';
import { holdSave, rememberSave, replayOr, savedId, saveSlot } from '../../common/utils/saves';

function day(value: string) { const date = new Date(value); date.setUTCHours(0, 0, 0, 0); return date; }
function nextDay(date: Date) { const end = new Date(date); end.setUTCDate(end.getUTCDate() + 1); return end; }

@Injectable()
export class StoreClosingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vouchers: DocumentVoucherService,
  ) {}

  /** With a key, a send again gives back the day the first one opened, also after midnight. */
  async create(user: RequestUser, dto: CreateClosingDto, idempotencyKey?: string) {
    const slot = saveSlot('store-day', user, idempotencyKey);
    if (!slot) return this.openDay(this.prisma, user, dto);
    return replayOr(
      () => this.prisma.$transaction(async (tx) => this.dayOfKey(tx, user, await savedId(tx, slot))),
      () =>
        this.prisma.$transaction(async (tx) => {
          const held = await this.dayOfKey(tx, user, await holdSave(tx, slot));
          if (held) return held;
          const session = await this.openDay(tx, user, dto);
          await rememberSave(tx, slot, session.id);
          return session;
        }),
    );
  }

  private async dayOfKey(tx: Prisma.TransactionClient, user: RequestUser, id: string | null) {
    const session = id ? await tx.storeClosingSession.findUnique({ where: { id } }) : null;
    if (session) assertShopScope(user, session.shopId);
    return session;
  }

  private async openDay(db: Prisma.TransactionClient, user: RequestUser, dto: CreateClosingDto) {
    // The shop given (mobile 3.1: owners and admins work across shops), else the person's own.
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId || !user.companyId) throw new BadRequestException('A company-linked shop is required');
    await verifyShopInTenant(this.prisma, user, shopId);
    // No date given: the shop's today in its company's time zone. Sales are dated that way, and the UTC date is
    // still yesterday in India from 18:30 to 24:00 UTC, which would close the wrong day.
    const closingDate = dto.closingDate ? day(dto.closingDate) : await shopToday(db, shopId);
    const existing = await db.storeClosingSession.findUnique({ where: { shopId_closingDate: { shopId, closingDate } } });
    if (existing) return existing;
    const previous = await db.storeClosingSession.findFirst({ where: { shopId, status: StoreClosingStatus.COMPLETED, closingDate: { lt: closingDate }, actualCash: { not: null } }, orderBy: { closingDate: 'desc' }, select: { actualCash: true } });
    return db.storeClosingSession.create({ data: { companyId: user.companyId, shopId, closingDate, openingCash: dto.openingCash ?? previous?.actualCash ?? 0 } });
  }

  async list(user: RequestUser, shopId?: string) {
    const target = shopId ?? user.shopId;
    if (!target) throw new BadRequestException('shopId is required');
    assertShopScope(user, target);
    const sessions = await this.prisma.storeClosingSession.findMany({ where: { shopId: target }, orderBy: { closingDate: 'desc' }, take: 100 });
    // B4b: each store day's till shifts (those that opened that day).
    const shifts = sessions.length
      ? await this.prisma.posShift.findMany({
          where: { shopId: target, businessDate: { in: sessions.map((session) => session.closingDate) } },
          select: { id: true, businessDate: true, status: true, posProfile: { select: { name: true } }, openingCash: true, openedAt: true, closedAt: true, expectedCash: true, actualCash: true, variance: true, varianceReason: true },
          orderBy: { openedAt: 'asc' },
        })
      : [];
    // A day not yet submitted shows what the drawer should hold so far (mobile 3.1): worked out as submit does.
    const counting = sessions.filter((session) => isDayOpen(session.status));
    const days = counting.map((session) => session.closingDate);
    const takings = counting.length ? await shopTakingsByDay(this.prisma, counting[0].companyId, target, days) : new Map<number, Takings>();
    const refunds = counting.length ? await cashRefundsByDay(this.prisma, counting[0].companyId, target, days) : new Map<number, Prisma.Decimal>();
    const paidOut = counting.length ? await cashPaidOutByDay(this.prisma, counting[0].companyId, target, days) : new Map<number, Prisma.Decimal>();
    const live = new Map(counting.map((session) => {
      const day = session.closingDate.getTime();
      return [session.id, this.expectedOf(session, takings.get(day)!, refunds.get(day), paidOut.get(day))];
    }));
    return sessions.map((session) => ({ ...session, ...(live.get(session.id) ?? {}), shifts: shifts.filter((shift) => shift.businessDate.getTime() === session.closingDate.getTime()) }));
  }

  /** The day's takings by method, its cash sales and the cash the drawer should hold (opening cash, cash in and out). */
  private async expectedFor(tx: Prisma.TransactionClient, session: { companyId: string; shopId: string; closingDate: Date; openingCash: Prisma.Decimal; cashDeposits: Prisma.Decimal; cashWithdrawals: Prisma.Decimal }) {
    const from = session.closingDate; const to = nextDay(from);
    // Money taken that day: receipts, and payment entries received at this shop. Cash is CASH and, once the books
    // are active, the cash-type modes of payment (B4c).
    const refunds = await cashRefundsByDay(tx, session.companyId, session.shopId, [from]);
    const paidOut = await cashPaidOutByDay(tx, session.companyId, session.shopId, [from]);
    return this.expectedOf(session, await shopTakings(tx, session.companyId, session.shopId, from, to), refunds.get(from.getTime()), paidOut.get(from.getTime()));
  }

  private expectedOf(session: { openingCash: Prisma.Decimal; cashDeposits: Prisma.Decimal; cashWithdrawals: Prisma.Decimal }, takings: Takings, refunded?: Prisma.Decimal, paidOut?: Prisma.Decimal) {
    const cashSales = takings.cash;
    // Cash handed back for returns that day.
    const cashRefunds = roundMoney(asMoney(refunded ?? 0));
    // Cash expenses, and suppliers paid from the drawer. Worked out anew: a day that was sent back keeps the figure of its first count.
    const cashExpenses = roundMoney(asMoney(paidOut ?? 0));
    const expectedCash = roundMoney(asMoney(session.openingCash).add(cashSales).sub(cashRefunds).sub(cashExpenses).add(session.cashDeposits).sub(session.cashWithdrawals));
    return { paymentTotals: takings.byMethod, cashSales, cashRefunds, cashExpenses, expectedCash };
  }

  async submit(user: RequestUser, id: string, dto: SubmitClosingDto) {
    const { shopId, closingDate } = await this.get(user, id);
    return this.prisma.$transaction(async (tx) => {
      // From here on no expense is taken from the drawer of this day: the figures below are those that are kept.
      await lockStoreDay(tx, shopId, closingDate);
      const session = await this.get(user, id, tx);
      if (!isDayOpen(session.status)) throw new BadRequestException('This store day cannot be submitted');
      // B4b: the day is counted once its till shifts are closed (an older shift left open counts too).
      const openShifts = await tx.posShift.findMany({ where: { shopId, status: PosShiftStatus.OPEN, businessDate: { lte: closingDate } }, select: { posProfile: { select: { name: true } } } });
      if (openShifts.length) throw new BadRequestException(`Close the open till shifts first: ${openShifts.map((shift) => shift.posProfile?.name ?? 'the shop till').join(', ')}`);
      const figures = await this.expectedFor(tx, session);
      const actualCash = roundMoney(asMoney(dto.actualCash)); const variance = roundMoney(actualCash.sub(figures.expectedCash));
      if (!variance.eq(0) && !dto.varianceReason?.trim()) throw new BadRequestException('A discrepancy reason is required when cash variance exists');
      return tx.storeClosingSession.update({ where: { id }, data: { status: StoreClosingStatus.PENDING_APPROVAL, submittedById: user.id, ...figures, actualCash, variance, varianceReason: dto.varianceReason?.trim() || null } });
      // An expense that is being saved holds the day for a moment: wait for it.
    }, { timeout: 20_000, maxWait: 10_000 });
  }

  async approve(user: RequestUser, id: string) { if (!['OWNER', 'ADMIN'].includes(String(user.role))) throw new ForbiddenException('Only an owner or admin may approve a closing'); const session = await this.get(user, id); if (session.status !== StoreClosingStatus.PENDING_APPROVAL) throw new BadRequestException('Closing is not awaiting approval'); if (session.submittedById === user.id) throw new BadRequestException('Self-approval is not allowed'); return this.prisma.storeClosingSession.update({ where: { id }, data: { status: StoreClosingStatus.APPROVED, approvedById: user.id, approvedAt: new Date() } }); }

  async reject(user: RequestUser, id: string, dto: RejectClosingDto) { if (!['OWNER', 'ADMIN'].includes(String(user.role))) throw new ForbiddenException('Only an owner or admin may reject a closing'); const session = await this.get(user, id); if (session.status !== StoreClosingStatus.PENDING_APPROVAL) throw new BadRequestException('Closing is not awaiting approval'); return this.prisma.storeClosingSession.update({ where: { id }, data: { status: StoreClosingStatus.REJECTED, rejectedAt: new Date(), rejectionReason: dto.reason } }); }

  async complete(user: RequestUser, id: string) { const session = await this.get(user, id); if (session.status === StoreClosingStatus.COMPLETED) return session; if (session.status !== StoreClosingStatus.APPROVED) throw new BadRequestException('Only an approved closing can be finalized'); return this.prisma.$transaction(async (tx) => { const updated = await tx.storeClosingSession.updateMany({ where: { id, status: StoreClosingStatus.APPROVED }, data: { status: StoreClosingStatus.COMPLETED, completedAt: new Date() } }); if (updated.count !== 1) throw new ConflictException('Closing was finalized concurrently');
      // Books active: only the cash variance posts (the sales and refunds behind the expected cash already posted
      // with their invoices and receipts). Cash over: Dr Cash / Cr Cash Short/Over; cash short: the reverse.
      const variance = asMoney(session.variance);
      await this.vouchers.post(tx, {
        shopId: session.shopId,
        sourceType: 'STORE_CLOSING',
        sourceId: session.id,
        sourceEvent: 'COMPLETE',
        postingDate: session.closingDate,
        description: `Store closing cash ${variance.gte(0) ? 'over' : 'short'}${session.varianceReason ? `: ${session.varianceReason}` : ''}`.slice(0, 500),
        createdById: user.id,
        lines: [
          { key: 'cash', shopId: session.shopId, amount: variance },
          { key: 'cash_short_over', shopId: session.shopId, amount: variance.neg() },
        ],
      });
      return tx.storeClosingSession.findUniqueOrThrow({ where: { id } }); }); }

  private async get(user: RequestUser, id: string, db: Pick<Prisma.TransactionClient, 'storeClosingSession'> = this.prisma) { const session = await db.storeClosingSession.findUnique({ where: { id } }); if (!session) throw new NotFoundException('Store closing session not found'); assertShopScope(user, session.shopId); return session; }
}
