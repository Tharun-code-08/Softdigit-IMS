import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import { isOneTimeSupplier, ONE_TIME_SUPPLIER_CODE, ONE_TIME_SUPPLIER_SELECT } from '../../common/utils/casual-parties';
import { shopListWhere } from '../../common/utils/shop-scope';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { throwDuplicateRecordConflict } from '../../common/errors/duplicate-conflict';
import { MailService } from '../../common/mail/mail.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { suppliersByPhone } from '../../common/utils/list-search';
import {
  assertCompanyScope,
  assertSupplierInTenant,
  companyIdForUser,
  supplierListWhere,
} from '../../common/utils/shop-scope';
import { CreateSupplierDto } from './dto/create-supplier.dto';
import { UpdateSupplierDto } from './dto/update-supplier.dto';
import { customFieldsInput } from '../../common/config/custom-field-values';
import { withCustomFieldFilter } from '../../common/config/custom-field-values';

/** The most one-time orders the One Time Supplier record lists. */
const ONE_TIME_PARTY_ORDER_LIMIT = 1000;

const SUPPLIER_DELETE_TOKEN_TYP = 'supplier-delete-confirm';

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async list(user: RequestUser, query: { cf?: string; search?: string; is_active?: boolean; cursor?: string; take?: number }) {
    const take = clampTake(query.take);
    const search = query.search?.trim();
    const byPhone = await suppliersByPhone(this.prisma, user, search);
    const where: Prisma.SupplierWhereInput = {
      deletedAt: null,
      ...supplierListWhere(user),
      ...(search
        ? {
            OR: [
              { supplierName: { contains: search, mode: 'insensitive' } },
              { supplierCode: { contains: search, mode: 'insensitive' } },
              ...(byPhone.length ? [{ id: { in: byPhone } }] : []),
            ],
          }
        : {}),
      ...(query.is_active !== undefined ? { isActive: query.is_active } : {}),
    };

    const rows = await this.prisma.supplier.findMany({
      where: withCustomFieldFilter(where, query.cf) as Prisma.SupplierWhereInput,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        customFields: true,
        id: true,
        supplierCode: true,
        supplierName: true,
        companyId: true,
        taxId: true,
        vatNumber: true,
        rating: true,
        categories: true,
        contactPerson: true,
        email: true,
        phone: true,
        street: true,
        city: true,
        state: true,
        postalCode: true,
        country: true,
        paymentTerms: true,
        bankName: true,
        accountNumber: true,
        routingNumber: true,
        iban: true,
        isActive: true,
      },
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items, meta };
  }

  /** A supplier's TDS section: the company's own; undefined leaves it as it is, null clears it. */
  private async tdsFields(companyId: string | null | undefined, dto: { tdsSectionId?: string | null }) {
    if (dto.tdsSectionId) {
      const section = await this.prisma.tdsSection.findFirst({ where: { id: dto.tdsSectionId, ...(companyId ? { companyId } : {}) }, select: { id: true } });
      if (!section) throw new BadRequestException('TDS section not found');
    }
    return { tdsSectionId: dto.tdsSectionId };
  }

  async create(user: RequestUser, dto: CreateSupplierDto) {
    const companyId = companyIdForUser(user);
    if (!companyId) {
      throw new BadRequestException('Organisation context is required to create a supplier');
    }
    const key = dto.idempotencyKey?.trim() || undefined;
    if (!key) return this.createSupplier(user, dto, companyId);
    // Mobile 3.3: a retry with the same key (the first answer lost on the way) returns the supplier it made; names
    // are not unique, so without this a retried add would make a twin.
    const scope = `supplier:create:company:${companyId}`;
    const { idempotencyKey: _key, ...payload } = dto;
    const fingerprint = idempotencyFingerprint(payload);
    return this.prisma.$transaction(async (tx) => {
      await lockIdempotencyKey(tx, key, scope);
      const prior = await getIdempotentResult<{ supplierId: string; fingerprint?: string }>(tx, key, scope);
      assertIdempotentPayload(prior, fingerprint);
      if (prior?.supplierId) {
        const existing = await tx.supplier.findUnique({ where: { id: prior.supplierId } });
        if (existing) return existing;
      }
      const created = await this.createSupplier(user, dto, companyId);
      await setIdempotentResult(tx, key, { supplierId: created.id, fingerprint }, user.id, scope);
      return created;
    }, { timeout: 15_000 });
  }

  private async createSupplier(user: RequestUser, dto: CreateSupplierDto, companyId: string) {
    if (dto.companyId && dto.companyId !== companyId) {
      assertCompanyScope(user, dto.companyId);
    }
    // Codes are unique per company; pick the next free SUP-nnnn if none given.
    let code = dto.supplierCode?.trim();
    if (code?.toUpperCase() === ONE_TIME_SUPPLIER_CODE) throw new BadRequestException(`${ONE_TIME_SUPPLIER_CODE} is kept for the One Time Supplier record`);
    if (!code) {
      const count = await this.prisma.supplier.count({ where: { companyId } });
      for (let n = count + 1; ; n += 1) {
        const candidate = `SUP-${String(n).padStart(4, '0')}`;
        const taken = await this.prisma.supplier.findFirst({
          where: { companyId, supplierCode: candidate },
          select: { id: true },
        });
        if (!taken) {
          code = candidate;
          break;
        }
      }
    }

    const existingByCode = await this.prisma.supplier.findFirst({
      where: { companyId, supplierCode: code },
      select: {
        id: true,
        supplierCode: true,
        supplierName: true,
        deletedAt: true,
        isActive: true,
      },
    });
    if (existingByCode) {
      throwDuplicateRecordConflict(
        `Supplier "${existingByCode.supplierName}" (${existingByCode.supplierCode}) already exists.`,
        {
          recordId: existingByCode.id,
          recordCode: existingByCode.supplierCode,
          recordName: existingByCode.supplierName,
          entity: 'Supplier',
          listPath: '/suppliers',
          isArchived: existingByCode.deletedAt != null || !existingByCode.isActive,
        },
        {
          userId: user.id,
          userEmail: user.email,
          shopId: user.shopId,
          companyId: user.companyId,
        },
      );
    }

    try {
      return await this.prisma.supplier.create({
      data: {
        customFields: customFieldsInput(dto.customFields),
        supplierCode: code,
        supplierName: dto.supplierName,
        companyId,
        taxId: dto.taxId ?? null,
        vatNumber: dto.vatNumber ?? null,
        ...(await this.tdsFields(companyId, dto).then((t) => ({ tdsSectionId: t.tdsSectionId ?? null }))),
        rating: dto.rating ?? 3,
        categories: Array.isArray(dto.categories) ? dto.categories : [],
        contactPerson: dto.contactPerson ?? null,
        email: dto.email?.toLowerCase?.() ?? null,
        phone: dto.phone ?? null,
        street: dto.street ?? null,
        city: dto.city ?? null,
        state: dto.state ?? null,
        postalCode: dto.postalCode ?? null,
        country: dto.country ?? null,
        paymentTerms: dto.paymentTerms ?? null,
        bankName: dto.bankName ?? null,
        accountNumber: dto.accountNumber ?? null,
        routingNumber: dto.routingNumber ?? null,
        iban: dto.iban ?? null,
        isActive: dto.isActive ?? true,
        createdById: user.id,
      },
    });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const retry = await this.prisma.supplier.findFirst({
          where: { companyId, supplierCode: code },
          select: {
            id: true,
            supplierCode: true,
            supplierName: true,
            deletedAt: true,
            isActive: true,
          },
        });
        if (retry) {
          throwDuplicateRecordConflict(
            `Supplier "${retry.supplierName}" (${retry.supplierCode}) already exists.`,
            {
              recordId: retry.id,
              recordCode: retry.supplierCode,
              recordName: retry.supplierName,
              entity: 'Supplier',
              listPath: '/suppliers',
              isArchived: retry.deletedAt != null || !retry.isActive,
            },
            {
              userId: user.id,
              userEmail: user.email,
              shopId: user.shopId,
              companyId: user.companyId,
            },
          );
        }
      }
      throw error;
    }
  }

  /**
   * The supplier's own columns, here and in what create and update return. The company row is not part of a
   * supplier: it also holds the plan, billing and platform columns, and no screen reads it from here.
   */
  async get(user: RequestUser, id: string) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id } });
    if (!supplier) throw new NotFoundException('Supplier not found');
    assertSupplierInTenant(user, supplier.companyId);
    return supplier;
  }

  /**
   * The One Time Supplier record's sellers: each person its purchase orders were for (by name and mobile number), with
   * their orders, newest first. Only the plants the caller can see.
   */
  async oneTimeParties(user: RequestUser, id: string) {
    const supplier = await this.get(user, id);
    if (!isOneTimeSupplier(supplier)) throw new BadRequestException('Only the One Time Supplier record has one-time suppliers');
    const orders = await this.prisma.purchaseOrderHeader.findMany({
      where: { supplierId: id, oneTimeSupplierName: { not: null }, shop: shopListWhere(user) },
      orderBy: [{ poDate: 'desc' }, { createdAt: 'desc' }],
      take: ONE_TIME_PARTY_ORDER_LIMIT,
      select: { id: true, poNumber: true, poDate: true, status: true, totalValue: true, currency: true, ...ONE_TIME_SUPPLIER_SELECT },
    });
    type Party = { name: string; phone: string | null; email: string | null; orderCount: number; orders: Array<{ id: string; poNumber: string; poDate: Date; status: string; totalValue: string | null; currency: string }> };
    const parties = new Map<string, Party>();
    for (const order of orders) {
      const name = order.oneTimeSupplierName!;
      const key = `${name.toLowerCase()}|${order.oneTimeSupplierPhone ?? ''}`;
      const party = parties.get(key) ?? { name, phone: order.oneTimeSupplierPhone, email: null, orderCount: 0, orders: [] };
      // The newest order's email (orders come newest first).
      party.email ??= order.oneTimeSupplierEmail;
      party.orderCount += 1;
      party.orders.push({ id: order.id, poNumber: order.poNumber, poDate: order.poDate, status: order.status, totalValue: order.totalValue?.toString() ?? null, currency: order.currency });
      parties.set(key, party);
    }
    return { data: [...parties.values()], truncated: orders.length === ONE_TIME_PARTY_ORDER_LIMIT };
  }

  async update(user: RequestUser, id: string, dto: UpdateSupplierDto) {
    const existing = await this.get(user, id);
    // The One Time Supplier record is found by its code, and its name is the supplier text on one-time orders,
    // receipts and bills: those stay, and it stays active. Its other details may be edited.
    if (isOneTimeSupplier(existing)) {
      const renamed = dto.supplierName !== undefined && dto.supplierName.trim() !== existing.supplierName;
      const recoded = dto.supplierCode !== undefined && dto.supplierCode.trim() !== existing.supplierCode;
      if (renamed || recoded || dto.isActive === false) {
        throw new BadRequestException('The One Time Supplier record keeps its name and code and stays active: one-time purchase orders are booked to it');
      }
    } else if (dto.supplierCode?.trim().toUpperCase() === ONE_TIME_SUPPLIER_CODE) {
      throw new BadRequestException(`${ONE_TIME_SUPPLIER_CODE} is kept for the One Time Supplier record`);
    }
    return this.prisma.supplier.update({
      where: { id },
      data: {
        customFields: customFieldsInput(dto.customFields),
        supplierCode: dto.supplierCode,
        supplierName: dto.supplierName,
        companyId: dto.companyId,
        taxId: dto.taxId,
        vatNumber: dto.vatNumber,
        ...(await this.tdsFields(companyIdForUser(user), dto)),
        rating: dto.rating,
        categories: dto.categories,
        contactPerson: dto.contactPerson,
        // null clears the field; undefined leaves it unchanged.
        email: dto.email === null ? null : dto.email?.toLowerCase?.(),
        phone: dto.phone,
        street: dto.street,
        city: dto.city,
        state: dto.state,
        postalCode: dto.postalCode,
        country: dto.country,
        paymentTerms: dto.paymentTerms,
        bankName: dto.bankName,
        accountNumber: dto.accountNumber,
        routingNumber: dto.routingNumber,
        iban: dto.iban,
        isActive: dto.isActive,
        updatedById: user.id,
      },
    });
  }

  async getDeletionImpact(user: RequestUser, id: string) {
    const supplier = await this.get(user, id);
    if (supplier.deletedAt) {
      throw new BadRequestException('Supplier is already deleted');
    }

    const [rfqCount, quotationCount, contractCount, purchaseOrderCount, rfqLinks] =
      await Promise.all([
        this.prisma.rfqSupplier.count({ where: { supplierId: id } }),
        this.prisma.supplierQuotationHeader.count({ where: { supplierId: id } }),
        this.prisma.contractHeader.count({ where: { supplierId: id } }),
        this.prisma.purchaseOrderHeader.count({
          where: { supplier: supplier.supplierName },
        }),
        this.prisma.rfqSupplier.findMany({
          where: { supplierId: id },
          include: {
            rfq: { select: { id: true, rfqNumber: true, title: true, status: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
      ]);

    return {
      supplier: {
        id: supplier.id,
        supplierName: supplier.supplierName,
        supplierCode: supplier.supplierCode,
      },
      counts: {
        rfqInvitations: rfqCount,
        quotations: quotationCount,
        contracts: contractCount,
        purchaseOrders: purchaseOrderCount,
      },
      linkedRfqs: rfqLinks.map((link) => ({
        id: link.rfq.id,
        rfqNumber: link.rfq.rfqNumber,
        title: link.rfq.title,
        status: link.rfq.status,
      })),
      note:
        'Deleting removes the supplier from active lists. RFQs, POs, and other documents keep their historical supplier name.',
    };
  }

  private adminNotificationEmail(): string {
    const configured = this.config.get<string>('ADMIN_NOTIFICATION_EMAIL')?.trim();
    if (configured) return configured;
    return 'office@softdigitconsulting.com';
  }

  private createDeletionToken(supplierId: string, requestedBy: RequestUser): string {
    return this.jwt.sign(
      {
        typ: SUPPLIER_DELETE_TOKEN_TYP,
        sub: supplierId,
        requestedBy: requestedBy.id,
        requestedByName: requestedBy.email,
      },
      { expiresIn: '48h' },
    );
  }

  private verifyDeletionToken(token: string): { supplierId: string } {
    if (!token?.trim()) {
      throw new BadRequestException('Confirmation token is required');
    }
    try {
      const payload = this.jwt.verify(token) as {
        typ?: string;
        sub?: string;
      };
      if (payload.typ !== SUPPLIER_DELETE_TOKEN_TYP || !payload.sub) {
        throw new BadRequestException('Invalid confirmation token');
      }
      return { supplierId: payload.sub };
    } catch {
      throw new BadRequestException('Confirmation link is invalid or expired');
    }
  }

  async requestDeletion(user: RequestUser, id: string) {
    const impact = await this.getDeletionImpact(user, id);
    if (isOneTimeSupplier(impact.supplier)) {
      throw new BadRequestException('The One Time Supplier record cannot be deleted: one-time purchase orders are booked to it');
    }

    if (!this.mail.isConfigured()) {
      throw new BadRequestException(
        'Email is not configured. Cannot send deletion confirmation to admin.',
      );
    }

    const adminEmail = this.adminNotificationEmail();
    const token = this.createDeletionToken(id, user);

    await this.mail.sendSupplierDeletionConfirm({
      adminEmail,
      supplierName: impact.supplier.supplierName,
      supplierCode: impact.supplier.supplierCode,
      requestedByName: user.email,
      confirmToken: token,
      rfqCount: impact.counts.rfqInvitations,
      quotationCount: impact.counts.quotations,
      contractCount: impact.counts.contracts,
      purchaseOrderCount: impact.counts.purchaseOrders,
    });

    return {
      pending: true,
      adminEmail,
      impact,
      message: `Confirmation email sent to ${adminEmail}. The supplier is not deleted until the link is opened.`,
    };
  }

  async confirmDeletion(token: string) {
    const { supplierId } = this.verifyDeletionToken(token);
    const supplier = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) {
      throw new NotFoundException('Supplier not found');
    }
    if (supplier.deletedAt) {
      return {
        success: true,
        alreadyDeleted: true,
        supplierName: supplier.supplierName,
        supplierCode: supplier.supplierCode,
        message: 'Supplier was already deleted.',
      };
    }

    await this.prisma.supplier.update({
      where: { id: supplierId },
      data: { isActive: false, deletedAt: new Date() },
    });

    return {
      success: true,
      alreadyDeleted: false,
      supplierName: supplier.supplierName,
      supplierCode: supplier.supplierCode,
      message: 'Supplier deleted successfully.',
    };
  }

  /** @deprecated Use requestDeletion + email confirm */
  async remove(user: RequestUser, id: string) {
    return this.requestDeletion(user, id);
  }
}
