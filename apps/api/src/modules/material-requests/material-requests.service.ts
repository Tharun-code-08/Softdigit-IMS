import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ApprovalService } from '../approvals/services/approval.service';

import { ApprovalStatus, ApprovalType, AuditAction, MaterialRequestPurpose, MaterialRequestStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { assertNotOrderedMeanwhile } from '../../common/purchasing/ordered-meanwhile';
import { shopToday } from '../../common/utils/tenant-today';
import { pageOrWhole } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { memberOf } from '../../common/auth/company-members';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import { assertEntryDecimals } from '../../common/utils/entry-decimals';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { MaterialRequestReorderService } from './material-request-reorder.service';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import { RfqsService } from '../rfqs/rfqs.service';
import { StockTransfersService } from '../stock-transfers/stock-transfers.service';
import type { CreateMaterialRequestDto, ListMaterialRequestsDto, UpdateMaterialRequestDto } from './dto/material-request.dto';

const DETAIL = {
  shop: { select: { id: true, shopNumber: true, shopName: true } },
  items: { include: { product: { select: { id: true, productCode: true, description: true, uom: true, purchasePrice: true } } }, orderBy: { product: { productCode: 'asc' as const } } },
  // B3.3c: the documents made from it.
  purchaseOrders: { select: { id: true, poNumber: true, status: true, supplier: true }, orderBy: { createdAt: 'asc' as const } },
  rfqs: { select: { id: true, rfqNumber: true, status: true }, orderBy: { createdAt: 'asc' as const } },
  transfers: { select: { id: true, transferNumber: true, status: true, fromShop: { select: { shopName: true } } }, orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.MaterialRequestInclude;

/** A request can be changed (and sent for approval again) until it is approved. */
const EDITABLE: MaterialRequestStatus[] = [MaterialRequestStatus.DRAFT, MaterialRequestStatus.REJECTED];

/**
 * B3.3a: material requests. A shop asks for goods (to buy, or to have moved from another shop); the request is
 * approved through the approvals inbox (MaterialRequestApprovalHandler) before it is ordered (B3.3c).
 */
@Injectable()
export class MaterialRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly reorder: MaterialRequestReorderService,
    private readonly purchaseOrders: PurchaseOrdersService,
    private readonly rfqs: RfqsService,
    private readonly transfers: StockTransfersService,
    /** S17: tells the approver (absent in hand-built unit tests). */
    @Optional() private readonly approvals?: ApprovalService,
  ) {}

  /** B3.3c: what is still to order on an approved request, for the purpose a document needs. */
  private async remaining(user: RequestUser, id: string, purpose: MaterialRequestPurpose) {
    const request = await this.get(user, id);
    if (request.status !== MaterialRequestStatus.APPROVED) throw new BadRequestException('Only an approved request with goods still to order can be ordered');
    if (request.purpose !== purpose) throw new BadRequestException(purpose === MaterialRequestPurpose.PURCHASE ? 'This request asks to move goods from another shop' : 'This request asks to buy the goods');
    const lines = request.items.map((item) => ({ item, left: item.quantity.minus(item.orderedQuantity) })).filter((l) => l.left.gt(0));
    if (!lines.length) throw new BadRequestException('Everything on this request has been ordered');
    const today = (await shopToday(this.prisma, request.shopId)).toISOString().slice(0, 10);
    return { request, lines, today };
  }

  /** B3.3c: a draft purchase order from this supplier for what is still to order, at each product's purchase price. */
  async makePurchaseOrder(user: RequestUser, id: string, supplier: string) {
    const { request, lines, today } = await this.remaining(user, id, MaterialRequestPurpose.PURCHASE);
    return this.purchaseOrders.create(user, {
      poDate: today,
      shopId: request.shopId,
      supplier,
      materialRequestId: request.id,
      remarks: `From material request ${request.requestNumber}`,
      items: lines.map(({ item, left }) => ({ productId: item.productId, lineDescription: item.product.description, orderQty: Number(left), rate: Number(item.product.purchasePrice) })),
    });
  }

  /** B3.3c: a draft RFQ for what is still to order. It doesn't count as ordered; a purchase order made from it does. */
  async makeRfq(user: RequestUser, id: string) {
    const { request, lines, today } = await this.remaining(user, id, MaterialRequestPurpose.PURCHASE);
    return this.rfqs.create(user, {
      shopId: request.shopId,
      rfqDate: today,
      title: `Prices for material request ${request.requestNumber}`,
      materialRequestId: request.id,
      items: lines.map(({ item, left }) => ({ productId: item.productId, description: item.product.description, quantity: Number(left), uom: item.product.uom })),
    });
  }

  /** B3.3c: a draft stock transfer from another shop to the request's shop for what is still to move. */
  async makeTransfer(user: RequestUser, id: string, fromShopId: string) {
    const { request, lines, today } = await this.remaining(user, id, MaterialRequestPurpose.TRANSFER);
    return this.transfers.create(user, {
      fromShopId,
      toShopId: request.shopId,
      transferDate: today,
      materialRequestId: request.id,
      notes: `From material request ${request.requestNumber}`,
      items: lines.map(({ item, left }) => ({ productId: item.productId, quantity: Number(left), uom: item.product.uom })),
    });
  }

  /** B3.3b: checks reorder levels now (as the nightly run does) for one shop, else the person's shops. */
  async reorderCheck(user: RequestUser, shopId?: string) {
    const companyId = requireCompanyId(user);
    if (shopId) {
      await verifyShopInTenant(this.prisma, user, shopId);
      assertShopScope(user, shopId);
    }
    const scoped = shopIdsForUser(user);
    return this.reorder.raise(companyId, { shopIds: shopId ? [shopId] : scoped?.length ? scoped : undefined, actorId: user.id });
  }

  async list(user: RequestUser, query: ListMaterialRequestsDto) {
    requireCompanyId(user);
    if (query.shop_id) {
      await verifyShopInTenant(this.prisma, user, query.shop_id);
      assertShopScope(user, query.shop_id);
    }
    const scoped = shopIdsForUser(user);
    const search = searchTerm(query.search);
    const { paged, args, answer } = pageOrWhole(query, 200);
    const rows = await this.prisma.materialRequest.findMany({
      where: {
        ...(query.shop_id ? { shopId: query.shop_id } : scoped?.length ? { shopId: { in: scoped } } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(search ? { requestNumber: { contains: search, mode: 'insensitive' as const } } : {}),
      },
      include: { shop: DETAIL.shop, _count: { select: { items: true } } },
      orderBy: paged ? [{ requestDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] : [{ createdAt: 'desc' }, { id: 'asc' }],
      ...args,
    });
    return answer(rows);
  }

  async get(user: RequestUser, id: string) {
    requireCompanyId(user);
    const request = await this.prisma.materialRequest.findUnique({ where: { id }, include: DETAIL });
    if (!request) throw new NotFoundException('Material request not found');
    assertShopScope(user, request.shopId);
    return request;
  }

  /**
   * Who a request can be sent to for approval (mobile 3.3, A17): the company's other active members, as submit
   * checks. Staff cannot read the people list (user:manage), so the request forms ask here.
   */
  async approvers(user: RequestUser) {
    const companyId = requireCompanyId(user);
    return this.prisma.user.findMany({
      where: { ...memberOf(companyId), isActive: true, deletedAt: null, id: { not: user.id } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 500,
    });
  }

  async create(user: RequestUser, dto: CreateMaterialRequestDto) {
    const companyId = requireCompanyId(user);
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('Choose the shop the goods are for');
    await verifyShopInTenant(this.prisma, user, shopId);
    assertShopScope(user, shopId);
    const items = await this.lines(companyId, dto.items);
    const requestDate = await shopToday(this.prisma, shopId);
    const key = dto.idempotencyKey?.trim() || undefined;
    const scope = `material-request:create:company:${companyId}`;
    const { idempotencyKey: _key, ...payload } = dto;
    const fingerprint = idempotencyFingerprint(payload);
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      // A retry with the same key (mobile 3.3: the first answer lost on the way) returns the request it made.
      await lockIdempotencyKey(tx, key, scope);
      const prior = await getIdempotentResult<{ materialRequestId: string; fingerprint?: string }>(tx, key, scope);
      assertIdempotentPayload(prior, fingerprint);
      if (prior?.materialRequestId) {
        const existing = await tx.materialRequest.findUnique({ where: { id: prior.materialRequestId }, include: DETAIL });
        if (existing) {
          assertShopScope(user, existing.shopId);
          return existing;
        }
      }
      await assertNotOrderedMeanwhile(tx, { shopId, seen: dto.lowStockSeen, items: dto.items, field: 'quantity' });
      const requestNumber = await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'MR', date: new Date() });
      const created = await tx.materialRequest.create({
        data: {
          companyId,
          shopId,
          requestNumber,
          requestDate,
          requiredBy: dto.requiredBy ? new Date(dto.requiredBy) : null,
          purpose: dto.purpose ?? MaterialRequestPurpose.PURCHASE,
          notes: dto.notes?.trim() || null,
          requestedById: user.id,
          items: { create: items.map((item) => ({ ...item, companyId })) },
        },
        include: DETAIL,
      });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'MATERIAL_REQUEST', entityId: created.id, newValues: { requestNumber, shopId, purpose: created.purpose, lines: items.length } }, tx);
      await setIdempotentResult(tx, key, { materialRequestId: created.id, fingerprint }, user.id, scope);
      return created;
    });
  }

  /** Replaces a draft or rejected request's details and lines. Its shop stays. */
  async update(user: RequestUser, id: string, dto: UpdateMaterialRequestDto) {
    const companyId = requireCompanyId(user);
    const current = await this.get(user, id);
    if (!EDITABLE.includes(current.status)) throw new BadRequestException('Only a draft or rejected request can be changed');
    if (dto.shopId && dto.shopId !== current.shopId) throw new BadRequestException("A request's shop cannot be changed");
    const items = await this.lines(companyId, dto.items);
    return this.prisma.$transaction(async (tx) => {
      // Sent for approval, or cancelled, since it was read: then it stays as its approver sees it.
      const { count } = await tx.materialRequest.updateMany({ where: { id, status: { in: EDITABLE } }, data: { updatedAt: new Date() } });
      if (count === 0) throw new BadRequestException('Only a draft or rejected request can be changed');
      await tx.materialRequestItem.deleteMany({ where: { requestId: id } });
      const updated = await tx.materialRequest.update({
        where: { id },
        data: {
          requiredBy: dto.requiredBy ? new Date(dto.requiredBy) : null,
          purpose: dto.purpose ?? current.purpose,
          notes: dto.notes?.trim() || null,
          items: { create: items.map((item) => ({ ...item, companyId })) },
        },
        include: DETAIL,
      });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'MATERIAL_REQUEST', entityId: id, newValues: { lines: items.length, purpose: updated.purpose } }, tx);
      return updated;
    });
  }

  /** Sends the request to another member of the company for approval (the approvals inbox decides it). */
  async submit(user: RequestUser, id: string, approverId: string) {
    const companyId = requireCompanyId(user);
    const request = await this.get(user, id);
    if (!EDITABLE.includes(request.status)) throw new BadRequestException('Only a draft or rejected request can be sent for approval');
    if (!request.items.length) throw new BadRequestException('Add at least one line');
    if (approverId === user.id || approverId === request.requestedById) throw new BadRequestException('Someone other than the requester must approve it');
    const approver = await this.prisma.user.findFirst({ where: { id: approverId, ...memberOf(companyId), isActive: true, deletedAt: null }, select: { id: true } });
    if (!approver) throw new BadRequestException('The approver must be an active member of this company');
    return this.prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.create({
        data: {
          companyId,
          requestedBy: user.id,
          assignedTo: approverId,
          approvalType: ApprovalType.MATERIAL_REQUEST,
          referenceId: request.id,
          documentNumber: request.requestNumber,
          description: `Material request ${request.requestNumber} for ${request.shop.shopName}: ${request.items.length} line${request.items.length === 1 ? '' : 's'}`,
          requiredAt: request.requiredBy,
          status: ApprovalStatus.PENDING,
        },
      });
      await this.approvals?.notifyRequested(tx, approval);
      const updated = await tx.materialRequest.update({
        where: { id },
        data: { status: MaterialRequestStatus.PENDING_APPROVAL, approvalAssigneeId: approverId, approvalId: approval.id, submittedAt: new Date(), decidedById: null, decidedAt: null, rejectionReason: null },
        include: DETAIL,
      });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'MATERIAL_REQUEST', entityId: id, newValues: { status: updated.status, approverId } }, tx);
      return updated;
    });
  }

  /** Withdraws a request that isn't waiting on its approver or already ordered. */
  async cancel(user: RequestUser, id: string) {
    const request = await this.get(user, id);
    if (request.status === MaterialRequestStatus.CANCELLED) return request;
    const cancellable: MaterialRequestStatus[] = [...EDITABLE, MaterialRequestStatus.APPROVED];
    if (!cancellable.includes(request.status)) throw new BadRequestException(request.status === MaterialRequestStatus.PENDING_APPROVAL ? 'It is waiting for approval; ask the approver to reject it first' : 'An ordered request cannot be cancelled');
    const updated = await this.prisma.materialRequest.update({ where: { id }, data: { status: MaterialRequestStatus.CANCELLED }, include: DETAIL });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'MATERIAL_REQUEST', entityId: id, newValues: { status: updated.status } });
    return updated;
  }

  /** The lines, each a product of this company listed once. */
  private async lines(companyId: string, items: { productId: string; quantity: number; notes?: string }[]) {
    const ids = items.map((i) => i.productId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A product is listed twice; put it on one line');
    await assertEntryDecimals(this.prisma, companyId, items);
    const products = await this.prisma.product.findMany({ where: { id: { in: ids }, companyId }, select: { id: true, isActive: true, isTemplate: true } });
    if (products.length !== ids.length) throw new BadRequestException("Every line must be one of this company's products");
    if (products.some((p) => p.isTemplate)) throw new BadRequestException('Ask for a variant, not its template');
    return items.map((i) => ({ productId: i.productId, quantity: new Prisma.Decimal(i.quantity), notes: i.notes?.trim() || null }));
  }
}
