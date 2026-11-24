import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalStatus, ApprovalType, AuditAction, MaterialRequestPurpose, MaterialRequestStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { shopToday } from '../../common/utils/tenant-today';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { memberOf } from '../../common/auth/company-members';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { MaterialRequestReorderService } from './material-request-reorder.service';
import type { CreateMaterialRequestDto, ListMaterialRequestsDto, UpdateMaterialRequestDto } from './dto/material-request.dto';

const DETAIL = {
  shop: { select: { id: true, shopNumber: true, shopName: true } },
  items: { include: { product: { select: { id: true, productCode: true, description: true, uom: true } } }, orderBy: { product: { productCode: 'asc' as const } } },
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
  ) {}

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
    return this.prisma.materialRequest.findMany({
      where: {
        ...(query.shop_id ? { shopId: query.shop_id } : scoped?.length ? { shopId: { in: scoped } } : {}),
        ...(query.status ? { status: query.status } : {}),
      },
      include: { shop: DETAIL.shop, _count: { select: { items: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
  }

  async get(user: RequestUser, id: string) {
    requireCompanyId(user);
    const request = await this.prisma.materialRequest.findUnique({ where: { id }, include: DETAIL });
    if (!request) throw new NotFoundException('Material request not found');
    assertShopScope(user, request.shopId);
    return request;
  }

  async create(user: RequestUser, dto: CreateMaterialRequestDto) {
    const companyId = requireCompanyId(user);
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('Choose the shop the goods are for');
    await verifyShopInTenant(this.prisma, user, shopId);
    assertShopScope(user, shopId);
    const items = await this.lines(companyId, dto.items);
    const requestDate = await shopToday(this.prisma, shopId);
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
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
    const products = await this.prisma.product.findMany({ where: { id: { in: ids }, companyId }, select: { id: true, isActive: true, isTemplate: true } });
    if (products.length !== ids.length) throw new BadRequestException("Every line must be one of this company's products");
    if (products.some((p) => p.isTemplate)) throw new BadRequestException('Ask for a variant, not its template');
    return items.map((i) => ({ productId: i.productId, quantity: new Prisma.Decimal(i.quantity), notes: i.notes?.trim() || null }));
  }
}
