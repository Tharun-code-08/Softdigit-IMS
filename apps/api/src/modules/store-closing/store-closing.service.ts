import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PosShiftStatus, Prisma, StoreClosingStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope } from '../../common/utils/shop-scope';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { asMoney, roundMoney } from '../../common/utils/money';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import type { CreateClosingDto, RejectClosingDto, SubmitClosingDto } from './dto/store-closing.dto';
import { shopTakings } from './day-takings';
import { closingWithoutTotals, readsTillTotals, shiftWithoutTotals } from './till-totals-access';

function day(value?: string) { const date = value ? new Date(value) : new Date(); date.setUTCHours(0, 0, 0, 0); return date; }
function nextDay(date: Date) { const end = new Date(date); end.setUTCDate(end.getUTCDate() + 1); return end; }

@Injectable()
export class StoreClosingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vouchers: DocumentVoucherService,
  ) {}

  async create(user: RequestUser, dto: CreateClosingDto) {
    // The shop given (mobile 3.1: owners and admins work across shops), else the person's own.
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId || !user.companyId) throw new BadRequestException('A company-linked shop is required');
    await verifyShopInTenant(this.prisma, user, shopId);
    const closingDate = day(dto.closingDate);
    const existing = await this.prisma.storeClosingSession.findUnique({ where: { shopId_closingDate: { shopId, closingDate } } });
    if (existing) return this.view(user, existing);
    const previous = await this.prisma.storeClosingSession.findFirst({ where: { shopId, status: StoreClosingStatus.COMPLETED, closingDate: { lt: closingDate }, actualCash: { not: null } }, orderBy: { closingDate: 'desc' }, select: { actualCash: true } });
    return this.view(user, await this.prisma.storeClosingSession.create({ data: { companyId: user.companyId, shopId, closingDate, openingCash: dto.openingCash ?? previous?.actualCash ?? 0 } }));
  }

  /** A store day as this person may see it: without its money unless they hold customer_payment:read. */
  private view<T extends { shopId: string }>(user: RequestUser, session: T) {
    return readsTillTotals(user, session.shopId) ? session : closingWithoutTotals(session);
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
    // Without customer_payment:read the count is blind: no takings, expected cash or counts (ASVS V8.2.1).
    if (!readsTillTotals(user, target)) {
      return sessions.map((session) => ({
        ...closingWithoutTotals(session),
        shifts: shifts.filter((shift) => shift.businessDate.getTime() === session.closingDate.getTime()).map((shift) => shiftWithoutTotals(shift)),
      }));
    }
    // A day not yet submitted shows what the drawer should hold so far (mobile 3.1): worked out as submit does.
    const live = await Promise.all(
      sessions.map((session) => (session.status === StoreClosingStatus.DRAFT || session.status === StoreClosingStatus.REJECTED ? this.expectedFor(session) : null)),
    );
    return sessions.map((session, index) => ({ ...session, ...(live[index] ?? {}), shifts: shifts.filter((shift) => shift.businessDate.getTime() === session.closingDate.getTime()) }));
  }

  /** The day's takings by method, its cash sales and the cash the drawer should hold (opening cash, cash in and out). */
  private async expectedFor(session: { companyId: string; shopId: string; closingDate: Date; openingCash: Prisma.Decimal; cashRefunds: Prisma.Decimal; cashExpenses: Prisma.Decimal; cashDeposits: Prisma.Decimal; cashWithdrawals: Prisma.Decimal }) {
    const from = session.closingDate; const to = nextDay(from);
    // Money taken that day: receipts, and payment entries received at this shop. Cash is CASH and, once the books
    // are active, the cash-type modes of payment (B4c).
    const takings = await shopTakings(this.prisma, session.companyId, session.shopId, from, to);
    const cashSales = takings.cash;
    const expectedCash = roundMoney(asMoney(session.openingCash).add(cashSales).sub(session.cashRefunds).sub(session.cashExpenses).add(session.cashDeposits).sub(session.cashWithdrawals));
    return { paymentTotals: takings.byMethod, cashSales, expectedCash };
  }

  async submit(user: RequestUser, id: string, dto: SubmitClosingDto) {
    const session = await this.get(user, id);
    if (![StoreClosingStatus.DRAFT, StoreClosingStatus.REJECTED].includes(session.status as 'DRAFT' | 'REJECTED')) throw new BadRequestException('This store day cannot be submitted');
    // B4b: the day is counted once its till shifts are closed (an older shift left open counts too).
    const openShifts = await this.prisma.posShift.findMany({ where: { shopId: session.shopId, status: PosShiftStatus.OPEN, businessDate: { lte: session.closingDate } }, select: { posProfile: { select: { name: true } } } });
    if (openShifts.length) throw new BadRequestException(`Close the open till shifts first: ${openShifts.map((shift) => shift.posProfile?.name ?? 'the shop till').join(', ')}`);
    const { paymentTotals: totals, cashSales, expectedCash } = await this.expectedFor(session);
    const actualCash = roundMoney(asMoney(dto.actualCash)); const variance = roundMoney(actualCash.sub(expectedCash));
    if (!variance.eq(0) && !dto.varianceReason?.trim()) throw new BadRequestException('A discrepancy reason is required when cash variance exists');
    return this.view(user, await this.prisma.$transaction(async (tx) => tx.storeClosingSession.update({ where: { id }, data: { status: StoreClosingStatus.PENDING_APPROVAL, submittedById: user.id, paymentTotals: totals, cashSales, expectedCash, actualCash, variance, varianceReason: dto.varianceReason?.trim() || null } })));
  }

  async approve(user: RequestUser, id: string) { if (!['OWNER', 'ADMIN'].includes(String(user.role))) throw new ForbiddenException('Only an owner or admin may approve a closing'); const session = await this.get(user, id); if (session.status !== StoreClosingStatus.PENDING_APPROVAL) throw new BadRequestException('Closing is not awaiting approval'); if (session.submittedById === user.id) throw new BadRequestException('Self-approval is not allowed'); return this.prisma.storeClosingSession.update({ where: { id }, data: { status: StoreClosingStatus.APPROVED, approvedById: user.id, approvedAt: new Date() } }); }

  async reject(user: RequestUser, id: string, dto: RejectClosingDto) { if (!['OWNER', 'ADMIN'].includes(String(user.role))) throw new ForbiddenException('Only an owner or admin may reject a closing'); const session = await this.get(user, id); if (session.status !== StoreClosingStatus.PENDING_APPROVAL) throw new BadRequestException('Closing is not awaiting approval'); return this.prisma.storeClosingSession.update({ where: { id }, data: { status: StoreClosingStatus.REJECTED, rejectedAt: new Date(), rejectionReason: dto.reason } }); }

  async complete(user: RequestUser, id: string) { const session = await this.get(user, id); if (session.status === StoreClosingStatus.COMPLETED) return this.view(user, session); if (session.status !== StoreClosingStatus.APPROVED) throw new BadRequestException('Only an approved closing can be finalized'); return this.prisma.$transaction(async (tx) => { const updated = await tx.storeClosingSession.updateMany({ where: { id, status: StoreClosingStatus.APPROVED }, data: { status: StoreClosingStatus.COMPLETED, completedAt: new Date() } }); if (updated.count !== 1) throw new ConflictException('Closing was finalized concurrently');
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
      return tx.storeClosingSession.findUniqueOrThrow({ where: { id } }); }).then((done) => this.view(user, done)); }

  private async get(user: RequestUser, id: string) { const session = await this.prisma.storeClosingSession.findUnique({ where: { id } }); if (!session) throw new NotFoundException('Store closing session not found'); assertShopScope(user, session.shopId); return session; }
}
