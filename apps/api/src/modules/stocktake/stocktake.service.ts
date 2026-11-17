import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalStatus, ApprovalType, AuditAction, Prisma, StockCountStatus, TransactionType } from '@prisma/client';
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
    return this.prisma.stockCountSession.findMany({ where: { shopId: target }, orderBy: { createdAt: 'desc' }, take: 100, include: { items: { include: { product: { select: { productCode: true, description: true } } } } } });
  }

  async updateItem(user: RequestUser, sessionId: string, itemId: string, dto: UpdateStocktakeItemDto) {
    const session = await this.get(user, sessionId);
    if (![StockCountStatus.DRAFT, StockCountStatus.COUNTING].includes(session.status as 'DRAFT' | 'COUNTING')) throw new BadRequestException('This stocktake is no longer countable');
    const item = session.items.find((row) => row.id === itemId);
    if (!item) throw new NotFoundException('Stocktake item not found');
    await this.prisma.stockCountSession.update({ where: { id: sessionId }, data: { status: StockCountStatus.COUNTING } });
    return this.prisma.stockCountItem.update({ where: { id: itemId }, data: { countedQty: dto.countedQty, varianceReason: dto.varianceReason ?? null, notes: dto.notes ?? null, countedById: user.id } });
  }

  async submit(user: RequestUser, sessionId: string) {
    const session = await this.get(user, sessionId);
    if (![StockCountStatus.DRAFT, StockCountStatus.COUNTING, StockCountStatus.REJECTED].includes(session.status as 'DRAFT' | 'COUNTING' | 'REJECTED')) throw new BadRequestException('This stocktake cannot be submitted');
    if (!session.approvalAssigneeId || session.approvalAssigneeId === user.id) throw new BadRequestException('A separate approver is required');
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.create({ data: { companyId: session.companyId, requestedBy: user.id, assignedTo: session.approvalAssigneeId!, approvalType: ApprovalType.INVENTORY_ADJUSTMENT, referenceId: session.id, documentNumber: session.sessionNumber, description: `Stocktake variance approval for ${session.sessionNumber}`, status: ApprovalStatus.PENDING } });
      return tx.stockCountSession.update({ where: { id: sessionId }, data: { status: StockCountStatus.PENDING_APPROVAL, submittedAt: new Date(), approvalId: approval.id }, include: { items: true } });
    });
  }

  async approve(user: RequestUser, sessionId: string) {
    const session = await this.get(user, sessionId);
    if (session.status !== StockCountStatus.PENDING_APPROVAL || session.approvalAssigneeId !== user.id || !session.approvalId) throw new BadRequestException('You are not authorized to approve this stocktake');
    if (session.startedById === user.id) throw new BadRequestException('Self-approval is not allowed');
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.updateMany({ where: { id: session.approvalId!, assignedTo: user.id, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.APPROVED, approvedAt: new Date() } });
      if (approval.count !== 1) throw new ConflictException('Approval was already processed');
      return tx.stockCountSession.update({ where: { id: sessionId }, data: { status: StockCountStatus.APPROVED, approvedById: user.id, approvedAt: new Date() }, include: { items: true } });
    });
  }

  async reject(user: RequestUser, sessionId: string, dto: RejectStocktakeDto) {
    const session = await this.get(user, sessionId);
    if (session.status !== StockCountStatus.PENDING_APPROVAL || session.approvalAssigneeId !== user.id || !session.approvalId) throw new BadRequestException('You are not authorized to reject this stocktake');
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.updateMany({ where: { id: session.approvalId!, assignedTo: user.id, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.REJECTED, rejectionReason: dto.reason, rejectedAt: new Date() } });
      if (approval.count !== 1) throw new ConflictException('Approval was already processed');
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
