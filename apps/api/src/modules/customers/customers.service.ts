import { requireCompanyId } from '../../common/utils/shop-scope';
import { assignableNode, defaultNodeId } from '../crm-groups/crm-nodes';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { AuditService } from '../audit/audit.service';
import { throwDuplicateRecordConflict } from '../../common/errors/duplicate-conflict';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { shopListWhere } from '../../common/utils/shop-scope';
import { repairOrphanShopsForUser, verifyShopInTenant } from '../../common/utils/shop-access';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { customersByPhone } from '../../common/utils/list-search';
import { DocumentNumberService } from '../stock/document-number.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { customFieldsInput } from '../../common/config/custom-field-values';
import { withCustomFieldFilter } from '../../common/config/custom-field-values';
import { holdSave, rememberSave, replayOr, savedId, saveSlot, type SaveSlot } from '../../common/utils/saves';

type CustomerDuplicateRow = {
  id: string;
  customerName: string;
  customerCode: string;
  isActive: boolean;
};

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
  ) {}

  async list(
    user: RequestUser,
    query: { cf?: string; search?: string; cursor?: string; take?: number; shop_id?: string } = {},
  ) {
    const take = clampTake(query.take);
    const search = query.search?.trim();
    const byPhone = await customersByPhone(this.prisma, user, search);
    const where: Prisma.CustomerWhereInput = {
      shop: shopListWhere(user),
      ...(query.shop_id ? { shopId: query.shop_id } : {}),
      ...(search
        ? {
            OR: [
              { customerName: { contains: search, mode: 'insensitive' } },
              { customerCode: { contains: search, mode: 'insensitive' } },
              ...(byPhone.length ? [{ id: { in: byPhone } }] : []),
            ],
          }
        : {}),
    };

    const rows = await this.prisma.customer.findMany({
      where: withCustomFieldFilter(where, query.cf) as Prisma.CustomerWhereInput,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: { id: 'asc' },
      select: {
        customFields: true,
        id: true,
        customerCode: true,
        customerName: true,
        email: true,
        phone: true,
        taxId: true,
        pan: true,
        street: true,
        city: true,
        state: true,
        postalCode: true,
        country: true,
        shippingAddress: true,
        creditLimit: true,
        paymentTerms: true,
        customerGroupId: true,
        territoryId: true,
        salesPersonId: true,
        isActive: true,
        shopId: true,
        shop: { select: { shopName: true } },
      },
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items, meta };
  }

  private throwCustomerDuplicate(
    user: RequestUser,
    existing: CustomerDuplicateRow,
    context: 'name' | 'code',
  ): never {
    const label = `"${existing.customerName}" (${existing.customerCode})`;
    const message =
      context === 'name'
        ? `Customer ${label} already exists for this plant.`
        : `Customer ${label} already exists for this plant. It may have been created during an earlier attempt.`;

    throwDuplicateRecordConflict(
      message,
      {
        recordId: existing.id,
        recordCode: existing.customerCode,
        recordName: existing.customerName,
        entity: 'Customer',
        listPath: '/customers',
        isArchived: !existing.isActive,
      },
      {
        userId: user.id,
        userEmail: user.email,
        shopId: user.shopId,
        companyId: user.companyId,
      },
    );
  }

  /** With a key, a send again gives back the customer the first one made. */
  async create(user: RequestUser, dto: CreateCustomerDto, idempotencyKey?: string) {
    const slot = saveSlot('customer', user, idempotencyKey);
    return replayOr(() => this.madeBefore(user, slot), () => this.createNew(user, dto, slot));
  }

  private async madeBefore(user: RequestUser, slot: SaveSlot | undefined) {
    if (!slot) return null;
    return this.prisma.$transaction(async (tx) => {
      const id = await savedId(tx, slot);
      return id ? tx.customer.findFirst({ where: { id, shop: shopListWhere(user) }, include: { shop: true } }) : null;
    });
  }

  private async createNew(user: RequestUser, dto: CreateCustomerDto, slot: SaveSlot | undefined) {
    await repairOrphanShopsForUser(this.prisma, user);
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    await verifyShopInTenant(this.prisma, user, shopId);

    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { companyId: true },
    });
    if (!shop?.companyId) {
      throw new BadRequestException(
        'This plant is not linked to your organisation yet. Refresh the Plants page and try again.',
      );
    }

    const customerName = dto.customerName.trim();
    const manualCode = dto.customerCode?.trim();
    // B2.2: the group and territory default to the company's, the sales person to none.
    const crm = {
      customerGroupId: dto.customerGroupId !== undefined ? await assignableNode(this.prisma, shop.companyId, 'customerGroup', dto.customerGroupId) : await defaultNodeId(this.prisma, shop.companyId, 'customerGroup'),
      territoryId: dto.territoryId !== undefined ? await assignableNode(this.prisma, shop.companyId, 'territory', dto.territoryId) : await defaultNodeId(this.prisma, shop.companyId, 'territory'),
      salesPersonId: (await assignableNode(this.prisma, shop.companyId, 'salesPerson', dto.salesPersonId)) ?? null,
    };

    const existingByName = await this.prisma.customer.findFirst({
      where: {
        shopId,
        customerName: { equals: customerName, mode: 'insensitive' },
      },
      select: { id: true, customerName: true, customerCode: true, isActive: true },
    });
    if (existingByName) {
      this.throwCustomerDuplicate(user, existingByName, 'name');
    }

    if (manualCode) {
      const existingByCode = await this.prisma.customer.findFirst({
        where: { shopId, customerCode: manualCode },
        select: { id: true, customerName: true, customerCode: true, isActive: true },
      });
      if (existingByCode) {
        this.throwCustomerDuplicate(user, existingByCode, 'code');
      }
    }

    let attemptedCode = manualCode ?? '';

    try {
      return await runSerializableTxWithRetry(this.prisma, async (tx) => {
        const held = await holdSave(tx, slot);
        if (held) return tx.customer.findUniqueOrThrow({ where: { id: held }, include: { shop: true } });
        const customerCode =
          attemptedCode ||
          (await this.numbers.nextConfiguredShopScopedNumber(tx, {
            shopId,
            docType: 'CUS',
            date: new Date(),
          }));
        attemptedCode = customerCode;

        const created = await tx.customer.create({
          data: {
            customFields: customFieldsInput(dto.customFields),
            customerCode,
            customerName,
            email: dto.email?.toLowerCase?.() ?? null,
            phone: dto.phone ?? null,
            taxId: dto.taxId ?? null,
            pan: dto.pan?.toUpperCase?.() ?? null,
            street: dto.street ?? null,
            city: dto.city ?? null,
            state: dto.state ?? null,
            postalCode: dto.postalCode ?? null,
            country: dto.country ?? null,
            shippingAddress: dto.shippingAddress ?? null,
            creditLimit: dto.creditLimit === undefined ? null : new Prisma.Decimal(dto.creditLimit),
            paymentTerms: dto.paymentTerms ?? null,
            ...crm,
            shopId,
            isActive: dto.isActive ?? true,
            createdById: user.id,
          },
          include: { shop: true },
        });
        await rememberSave(tx, slot, created.id);
        return created;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        attemptedCode
      ) {
        const existingByCode = await this.prisma.customer.findFirst({
          where: { shopId, customerCode: attemptedCode },
          select: { id: true, customerName: true, customerCode: true, isActive: true },
        });
        if (existingByCode) {
          this.throwCustomerDuplicate(user, existingByCode, 'code');
        }
      }
      throw error;
    }
  }

  async get(user: RequestUser, id: string) {
    const item = await this.prisma.customer.findUnique({ where: { id }, include: { shop: true } });
    if (!item) throw new NotFoundException('Customer not found');
    await verifyShopInTenant(this.prisma, user, item.shopId);
    return item;
  }

  async update(user: RequestUser, id: string, dto: UpdateCustomerDto) {
    const existing = await this.get(user, id);
    if (dto.shopId) await verifyShopInTenant(this.prisma, user, dto.shopId);
    // Apps plan S13: changing a credit limit is a credit controller's call (PUT /customers/:id/credit-limit).
    // An edit form that sends the limit back unchanged still saves.
    if (dto.creditLimit !== undefined && !sameLimit(existing.creditLimit, dto.creditLimit) && !holdsPermission(user.permissions ?? [], 'accounting:approve')) {
      throw new ForbiddenException('Only a credit controller (the accounting:approve permission) can change a credit limit');
    }
    const companyId = requireCompanyId(user);
    const crm = {
      customerGroupId: await assignableNode(this.prisma, companyId, 'customerGroup', dto.customerGroupId),
      territoryId: await assignableNode(this.prisma, companyId, 'territory', dto.territoryId),
      salesPersonId: await assignableNode(this.prisma, companyId, 'salesPerson', dto.salesPersonId),
    };
    return this.prisma.customer.update({
      where: { id },
      data: {
        customFields: customFieldsInput(dto.customFields),
        customerName: dto.customerName,
        // null clears the field; undefined leaves it unchanged.
        email: dto.email === null ? null : dto.email?.toLowerCase?.(),
        phone: dto.phone,
        taxId: dto.taxId,
        pan: dto.pan === null ? null : dto.pan?.toUpperCase?.(),
        street: dto.street,
        city: dto.city,
        state: dto.state,
        postalCode: dto.postalCode,
        country: dto.country,
        shippingAddress: dto.shippingAddress,
        creditLimit: dto.creditLimit === undefined ? undefined : new Prisma.Decimal(dto.creditLimit),
        paymentTerms: dto.paymentTerms,
        ...crm,
        shopId: dto.shopId ?? existing.shopId,
        isActive: dto.isActive,
        updatedById: user.id,
      },
      include: { shop: true },
    });
  }

  /** Sets or removes a customer's credit limit (apps plan S13), and records the change in the audit log. */
  async setCreditLimit(user: RequestUser, id: string, creditLimit: number | null) {
    const existing = await this.get(user, id);
    const updated = await this.prisma.customer.update({
      where: { id },
      data: { creditLimit: creditLimit === null ? null : new Prisma.Decimal(creditLimit), updatedById: user.id },
      select: { id: true, customerName: true, creditLimit: true },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'CUSTOMER_CREDIT_LIMIT',
      entityId: id,
      oldValues: { creditLimit: existing.creditLimit?.toFixed(2) ?? null },
      newValues: { creditLimit: updated.creditLimit?.toFixed(2) ?? null },
    });
    return { id: updated.id, customerName: updated.customerName, creditLimit: updated.creditLimit?.toFixed(2) ?? null };
  }
}

function sameLimit(current: Prisma.Decimal | null, next: number | null): boolean {
  if (current === null || next === null) return current === next;
  return current.equals(next);
}
