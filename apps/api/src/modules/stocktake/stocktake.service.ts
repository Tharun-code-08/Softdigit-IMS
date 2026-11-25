import { SerialNumbersService, cleanSerials } from '../serials/serial-numbers.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ApprovalService } from '../approvals/services/approval.service';

import { ApprovalStatus, ApprovalType, AuditAction, Prisma, SerialNumberStatus, StockCountStatus, TransactionType } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope } from '../../common/utils/shop-scope';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { StockService } from '../stock/stock.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import type { CreateStocktakeDto, RejectStocktakeDto, UpdateStocktakeItemDto } from './dto/stocktake.dto';
import { memberOf } from '../../common/auth/company-members';

@Injectable()
export class StocktakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly valuation: StockValuationService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly stockVouchers: DocumentVoucherService,
    /** B3.7d: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
    /** S17: tells the approver and the requester (absent in hand-built unit tests). */
    @Optional() private readonly approvals?: ApprovalService,
  ) {}

  async create(user: RequestUser, dto: CreateStocktakeDto) {
    const shopId = user.shopId;
    if (!shopId || !user.companyId) throw new BadRequestException('A company-linked shop is required');
    const companyId = user.companyId;
    assertShopScope(user, shopId);
    if (dto.approvalAssigneeId === user.id) throw new BadRequestException('The counter cannot approve their own stocktake');
    // People belong to a company through their membership.
    const assignee = await this.prisma.user.findFirst({ where: { id: dto.approvalAssigneeId, ...memberOf(companyId), isActive: true, deletedAt: null }, select: { id: true } });
    if (!assignee) throw new BadRequestException('Approval user must belong to this organisation');
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const number = await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'STC', date: new Date() });
      const plants = await tx.productPlant.findMany({ where: { shopId, isActive: true, ...(dto.productIds?.length ? { productId: { in: dto.productIds } } : {}), ...(dto.categoryFilter ? { product: { category: dto.categoryFilter, isActive: true } } : { product: { isActive: true } }) }, select: { productId: true, product: { select: { productCode: true, description: true, category: true } } } });
      if (!plants.length) throw new BadRequestException('No products match this stocktake');
      const items = [] as Array<{ productId: string; expectedQty: Prisma.Decimal }>;
      for (const plant of plants) items.push({ productId: plant.productId, expectedQty: await this.stock.resolveBalance(tx, shopId, plant.productId) });
      const session = await tx.stockCountSession.create({ data: { sessionNumber: number, companyId, shopId, countType: dto.countType ?? 'FULL', categoryFilter: dto.categoryFilter ?? null, assignedCounterIds: dto.assignedCounterIds ?? [], approvalAssigneeId: dto.approvalAssigneeId, status: StockCountStatus.DRAFT, remarks: dto.remarks ?? null, startedById: user.id, items: { create: items.map((item) => ({ productId: item.productId, expectedQty: item.expectedQty, countedQty: 0 })) } }, include: { items: { include: { product: true } } } });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'STOCKTAKE', entityId: session.id, newValues: { sessionNumber: number, itemCount: items.length, countType: session.countType } }, tx);
      return session;
    });
  }

  async list(user: RequestUser, shopId?: string) {
    const target = shopId ?? user.shopId;
    if (!target) throw new BadRequestException('shopId is required');
    assertShopScope(user, target);
    const sessions = await this.prisma.stockCountSession.findMany({ where: { shopId: target }, orderBy: { createdAt: 'desc' }, take: 100, include: { items: { include: { product: { select: { productCode: true, description: true, isSerialised: true } } } } } });
    // B3.7d: for serialised products (serials module on), how many units the shop holds by serial, and in all, now.
    const serialised = [...new Set(sessions.flatMap((s) => s.items.filter((i) => i.product.isSerialised).map((i) => i.productId)))];
    const companyId = serialised.length && this.serials ? await this.serials.companyFor(this.prisma as unknown as Prisma.TransactionClient, target) : null;
    if (!companyId) return sessions;
    const tracked = new Map((await this.prisma.serialNumber.groupBy({ by: ['productId'], where: { companyId, shopId: target, productId: { in: serialised }, status: SerialNumberStatus.IN_STOCK }, _count: { _all: true } })).map((g) => [g.productId, g._count._all]));
    const onHand = new Map<string, number>();
    for (const productId of serialised) onHand.set(productId, Number(await this.stock.resolveBalance(this.prisma, target, productId)));
    return sessions.map((s) => ({ ...s, items: s.items.map((i) => (i.product.isSerialised ? { ...i, serialTracked: tracked.get(i.productId) ?? 0, serialOnHand: onHand.get(i.productId) ?? 0 } : i)) }));
  }

  /**
   * B3.7d: checks every serialised line's serials against the count (serials module on), without writing; throws the
   * first problem. Submit runs it so a count that can't post is never sent for approval.
   */
  /** B3.7d: also used by the approvals inbox (StocktakeApprovalHandler) before it approves a count. */
  async checkSerials(tx: Prisma.TransactionClient, session: { shopId: string; sessionNumber: string; items: { productId: string; countedQty: Prisma.Decimal; expectedQty: Prisma.Decimal | null; serialNumbers: string[] }[] }) {
    const companyId = this.serials ? await this.serials.companyFor(tx, session.shopId) : null;
    if (!companyId) return null;
    // Only the serialised lines, looked up together.
    const products = await tx.product.findMany({ where: { id: { in: session.items.map((i) => i.productId) }, isSerialised: true }, select: { id: true, isSerialised: true, productCode: true } });
    const plans = new Map<string, NonNullable<Awaited<ReturnType<SerialNumbersService['planCount']>>>>();
    if (!products.length) return { companyId, plans };
    const tracked = new Map((await tx.serialNumber.groupBy({ by: ['productId'], where: { companyId, shopId: session.shopId, productId: { in: products.map((p) => p.id) }, status: SerialNumberStatus.IN_STOCK }, _count: { _all: true } })).map((g) => [g.productId, g._count._all]));
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const item of session.items) {
      const product = byId.get(item.productId);
      if (!product) continue;
      const onHand = await this.stock.resolveBalance(tx, session.shopId, item.productId);
      const plan = await this.serials!.planCount(tx, { companyId, shopId: session.shopId, productId: item.productId, countedQty: item.countedQty, expectedQty: item.expectedQty ?? 0, onHand, serials: item.serialNumbers, label: session.sessionNumber, product, tracked: tracked.get(item.productId) ?? 0 });
      if (plan) plans.set(item.productId, plan);
    }
    return { companyId, plans };
  }

  async updateItem(user: RequestUser, sessionId: string, itemId: string, dto: UpdateStocktakeItemDto) {
    const session = await this.get(user, sessionId);
    const item = session.items.find((row) => row.id === itemId);
    if (!item) throw new NotFoundException('Stocktake item not found');
    // B3.7d: an approved count's quantities are fixed, but its serials can still be corrected (a serial sold or
    // moved after approval would otherwise leave it unpostable).
    if (session.status === StockCountStatus.APPROVED) {
      if (dto.countedQty !== undefined || dto.varianceReason !== undefined || dto.notes !== undefined || dto.serialNumbers === undefined) {
        throw new BadRequestException('This stocktake is approved: only the serials of its lines can still be corrected');
      }
      // Only while it is still approved: a post that committed meanwhile keeps the serials it posted with.
      const changed = await this.prisma.stockCountItem.updateMany({ where: { id: itemId, sessionId, session: { status: StockCountStatus.APPROVED } }, data: { serialNumbers: cleanSerials(dto.serialNumbers) } });
      if (changed.count !== 1) throw new ConflictException('This stocktake changed meanwhile; reload it');
      return this.prisma.stockCountItem.findUniqueOrThrow({ where: { id: itemId } });
    }
    // A rejected count can be corrected (counts and serials) and submitted again.
    if (![StockCountStatus.DRAFT, StockCountStatus.COUNTING, StockCountStatus.REJECTED].includes(session.status as 'DRAFT' | 'COUNTING' | 'REJECTED')) throw new BadRequestException('This stocktake is no longer countable');
    if (dto.countedQty === undefined && dto.serialNumbers === undefined && dto.varianceReason === undefined && dto.notes === undefined) throw new BadRequestException('Nothing to update');
    // Only while still countable: a submit that committed meanwhile keeps the count it sent.
    const editable = [StockCountStatus.DRAFT, StockCountStatus.COUNTING, StockCountStatus.REJECTED];
    const opened = await this.prisma.stockCountSession.updateMany({ where: { id: sessionId, status: { in: editable } }, data: { status: StockCountStatus.COUNTING } });
    if (opened.count !== 1) throw new ConflictException('This stocktake changed meanwhile; reload it');
    return this.prisma.stockCountItem.update({
      where: { id: itemId },
      data: {
        ...(dto.countedQty !== undefined ? { countedQty: dto.countedQty } : {}),
        ...(dto.varianceReason !== undefined ? { varianceReason: dto.varianceReason || null } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes || null } : {}),
        ...(dto.serialNumbers !== undefined ? { serialNumbers: cleanSerials(dto.serialNumbers) } : {}),
        countedById: user.id,
      },
    });
  }

  async submit(user: RequestUser, sessionId: string) {
    const session = await this.get(user, sessionId);
    if (![StockCountStatus.DRAFT, StockCountStatus.COUNTING, StockCountStatus.REJECTED].includes(session.status as 'DRAFT' | 'COUNTING' | 'REJECTED')) throw new BadRequestException('This stocktake cannot be submitted');
    if (!session.approvalAssigneeId || session.approvalAssigneeId === user.id) throw new BadRequestException('A separate approver is required');
    // B3.7d: serialised lines must name the right serials before the count goes for approval.
    await this.checkSerials(this.prisma as unknown as Prisma.TransactionClient, session);
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.create({ data: { companyId: session.companyId, requestedBy: user.id, assignedTo: session.approvalAssigneeId!, approvalType: ApprovalType.INVENTORY_ADJUSTMENT, referenceId: session.id, documentNumber: session.sessionNumber, description: `Stocktake variance approval for ${session.sessionNumber}`, status: ApprovalStatus.PENDING } });
      await this.approvals?.notifyRequested(tx, approval);
      return tx.stockCountSession.update({ where: { id: sessionId }, data: { status: StockCountStatus.PENDING_APPROVAL, submittedAt: new Date(), approvalId: approval.id }, include: { items: true } });
    });
  }

  async approve(user: RequestUser, sessionId: string) {
    const session = await this.get(user, sessionId);
    if (session.status !== StockCountStatus.PENDING_APPROVAL || session.approvalAssigneeId !== user.id || !session.approvalId) throw new BadRequestException('You are not authorized to approve this stocktake');
    if (session.startedById === user.id) throw new BadRequestException('Self-approval is not allowed');
    // B3.7d: the serials must still check out (stock, the module or the product may have changed since submit); the
    // approver can reject the count for correction instead.
    await this.checkSerials(this.prisma as unknown as Prisma.TransactionClient, session);
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.updateMany({ where: { id: session.approvalId!, assignedTo: user.id, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.APPROVED, approvedAt: new Date() } });
      if (approval.count !== 1) throw new ConflictException('Approval was already processed');
      if (this.approvals) await this.approvals.notifyDecided(tx, await tx.approvalRequest.findUniqueOrThrow({ where: { id: session.approvalId! } }), 'APPROVED', { deciderId: user.id });
      return tx.stockCountSession.update({ where: { id: sessionId }, data: { status: StockCountStatus.APPROVED, approvedById: user.id, approvedAt: new Date() }, include: { items: true } });
    });
  }

  async reject(user: RequestUser, sessionId: string, dto: RejectStocktakeDto) {
    const session = await this.get(user, sessionId);
    if (session.status !== StockCountStatus.PENDING_APPROVAL || session.approvalAssigneeId !== user.id || !session.approvalId) throw new BadRequestException('You are not authorized to reject this stocktake');
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.updateMany({ where: { id: session.approvalId!, assignedTo: user.id, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.REJECTED, rejectionReason: dto.reason, rejectedAt: new Date() } });
      if (approval.count !== 1) throw new ConflictException('Approval was already processed');
      if (this.approvals) await this.approvals.notifyDecided(tx, await tx.approvalRequest.findUniqueOrThrow({ where: { id: session.approvalId! } }), 'REJECTED', { deciderId: user.id, reason: dto.reason });
      return tx.stockCountSession.update({ where: { id: sessionId }, data: { status: StockCountStatus.REJECTED, rejectedById: user.id, rejectedAt: new Date(), rejectionReason: dto.reason } });
    });
  }

  async post(user: RequestUser, sessionId: string) {
    const session = await this.get(user, sessionId);
    if (session.status === StockCountStatus.POSTED) return session;
    if (session.status !== StockCountStatus.APPROVED) throw new BadRequestException('Only an approved stocktake can be posted');
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const locked = await tx.stockCountSession.findUnique({ where: { id: sessionId }, include: { items: true } });
      if (!locked || locked.status !== StockCountStatus.APPROVED) { if (locked?.status === StockCountStatus.POSTED) return locked; throw new ConflictException('Stocktake status changed'); }
      // Variances are valued with the shop's own costing method: a shortfall
      // consumes FIFO layers in a FIFO shop, and a surplus comes in at the
      // current average cost.
      const method = await this.valuation.costingMethodFor(tx, locked.shopId);
      // The variances move stock today in the shop's own calendar.
      const postedAt = await shopToday(tx, locked.shopId);
      // Net book value the count added (surpluses) less what it removed (shortfalls).
      let netValue = new Prisma.Decimal(0);
      // B3.7d: a serialised product's difference names its serials (checked again now): missing ones are written off,
      // found ones (and units registered) come in. A failure leaves the session APPROVED with its serials editable.
      const serialPlan = await this.checkSerials(tx, locked);
      if (serialPlan) {
        const document = { type: 'STOCKTAKE', id: locked.id, number: locked.sessionNumber };
        for (const item of locked.items) {
          const plan = serialPlan.plans.get(item.productId);
          if (!plan) continue;
          if (plan.missing.length) await this.serials!.move(tx, { companyId: serialPlan.companyId, productId: item.productId, quantity: plan.missing.length, serials: plan.missing, from: [SerialNumberStatus.IN_STOCK], fromShopId: locked.shopId, to: { status: SerialNumberStatus.SCRAPPED }, event: 'LOST_IN_COUNT', document, userId: user.id, label: `${locked.sessionNumber} short` });
          if (plan.found.length) await this.serials!.found(tx, { companyId: serialPlan.companyId, shopId: locked.shopId, productId: item.productId, quantity: plan.found.length, serials: plan.found, document, userId: user.id, label: `${locked.sessionNumber} over` });
        }
      }
      for (const item of locked.items) {
        const expected = item.expectedQty ?? new Prisma.Decimal(0);
        const variance = new Prisma.Decimal(item.countedQty).sub(expected);
        if (variance.eq(0)) continue;
        const qty = variance.abs();
        const movement = { type: TransactionType.ADJUSTMENT, ref: locked.sessionNumber, date: postedAt, shopId: locked.shopId, productId: item.productId, qty, method, remarks: item.varianceReason ?? 'Approved stocktake variance', sourceType: 'STOCKTAKE', sourceId: locked.id, sourceLineId: item.id, idempotencyKey: `stocktake:${locked.id}:${item.id}`, userId: user.id };
        if (variance.gt(0)) {
          const summary = await tx.stockSummary.findUnique({ where: { shopId_productId: { shopId: locked.shopId, productId: item.productId } }, select: { avgCost: true } });
          const gained = await this.valuation.postInflow(tx, { ...movement, unitCost: summary?.avgCost ?? new Prisma.Decimal(0) });
          netValue = netValue.add(gained.movement.value ?? 0);
        } else {
          const lost = await this.valuation.postOutflow(tx, movement);
          netValue = netValue.sub(lost.movement.value ?? 0);
        }
      }
      // Books active: a net surplus is Dr Stock In Hand / Cr Stock Adjustment; a net shortfall the reverse.
      await this.stockVouchers.post(tx, {
        shopId: locked.shopId,
        sourceType: 'STOCKTAKE',
        sourceId: locked.id,
        sourceEvent: 'POST',
        reference: locked.sessionNumber,
        description: `Stocktake ${locked.sessionNumber} variances`,
        createdById: user.id,
        lines: [
          { key: 'stock_in_hand', shopId: locked.shopId, amount: netValue },
          { key: 'stock_adjustment', shopId: locked.shopId, amount: netValue.neg() },
        ],
      });
      return tx.stockCountSession.update({ where: { id: locked.id }, data: { status: StockCountStatus.POSTED, postedAt: new Date() }, include: { items: true } });
    });
  }

  private async get(user: RequestUser, id: string) {
    const session = await this.prisma.stockCountSession.findUnique({ where: { id }, include: { items: { include: { product: true } } } });
    if (!session) throw new NotFoundException('Stocktake not found');
    assertShopScope(user, session.shopId);
    return session;
  }
}
