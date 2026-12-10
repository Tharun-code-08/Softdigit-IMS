import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { itemTaxFor, loadHsnRates, type HsnRates } from '../../common/tax/item-tax';
import { buildUpdateProductAudit, type ProductChangedFields } from '../../common/state-machines/product-audit';
import { AuditService } from '../audit/audit.service';
import type { ListProductTaxDto, UpdateProductTaxDto } from './dto/product-tax.dto';

const SELECT = {
  id: true,
  productCode: true,
  description: true,
  category: true,
  hsnCode: true,
  gstRate: true,
  taxPreference: true,
  isActive: true,
} satisfies Prisma.ProductSelect;

type Row = Prisma.ProductGetPayload<{ select: typeof SELECT }>;

/** Active products with no HSN code. */
const NO_HSN: Prisma.ProductWhereInput = { OR: [{ hsnCode: null }, { hsnCode: '' }] };

/**
 * A product's tax details (HSN code, GST rate, taxable or not) for the Compliance "Product tax" screen.
 * The product table belongs to Inventory, so this service lives with it: Compliance asks for the list and
 * the edit through it and writes nothing to the products table itself. The edit is an audited product update.
 */
@Injectable()
export class ProductTaxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private serialize(row: Row, hsnRates: HsnRates) {
    const tax = itemTaxFor(hsnRates, { hsnCode: row.hsnCode, productRate: row.gstRate });
    return {
      id: row.id,
      productCode: row.productCode,
      description: row.description,
      category: row.category,
      hsnCode: row.hsnCode,
      gstRate: Number(row.gstRate ?? 0),
      taxPreference: row.taxPreference,
      isActive: row.isActive,
      // An HSN rate set in GST setup overrides the product's own rate.
      effectiveGstRate: tax.gstRate.toString(),
      gstRateSource: tax.source,
    };
  }

  private scope(user: RequestUser): Prisma.ProductWhereInput {
    const where: Prisma.ProductWhereInput = { companyId: requireCompanyId(user) };
    const shops = shopIdsForUser(user);
    if (shops) where.plants = { some: { shopId: { in: shops } } };
    return where;
  }

  async list(user: RequestUser, query: ListProductTaxDto) {
    const companyId = requireCompanyId(user);
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const search = query.search?.trim();
    const where: Prisma.ProductWhereInput = {
      AND: [
        this.scope(user),
        { isActive: true },
        ...(query.missingHsn ? [NO_HSN] : []),
        ...(search
          ? [{
              OR: [
                { productCode: { contains: search, mode: 'insensitive' as const } },
                { description: { contains: search, mode: 'insensitive' as const } },
                { hsnCode: { startsWith: search } },
              ],
            }]
          : []),
      ],
    };
    const [rows, total, missingHsn, hsnRates] = await Promise.all([
      this.prisma.product.findMany({ where, select: SELECT, orderBy: [{ productCode: 'asc' }], skip: (page - 1) * limit, take: limit }),
      this.prisma.product.count({ where }),
      this.prisma.product.count({ where: { AND: [this.scope(user), { isActive: true }, NO_HSN] } }),
      loadHsnRates(this.prisma, companyId),
    ]);
    return {
      items: rows.map((row) => this.serialize(row, hsnRates)),
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      /** Products still without an HSN code, whatever the filter. */
      summary: { missingHsn },
    };
  }

  async update(user: RequestUser, id: string, dto: UpdateProductTaxDto) {
    const companyId = requireCompanyId(user);
    const existing = await this.prisma.product.findFirst({ where: { AND: [this.scope(user), { id }] }, select: SELECT });
    if (!existing) throw new NotFoundException('Product not found');

    const hsnCode = dto.hsnCode === undefined ? undefined : dto.hsnCode?.trim() ? dto.hsnCode.trim() : null;
    const changedFields: ProductChangedFields = {};
    if (hsnCode !== undefined && hsnCode !== existing.hsnCode) changedFields.hsnCode = { old: existing.hsnCode, new: hsnCode };
    if (dto.taxPreference !== undefined && dto.taxPreference !== existing.taxPreference) {
      changedFields.taxPreference = { old: existing.taxPreference, new: dto.taxPreference };
    }
    if (dto.gstRate !== undefined && Number(dto.gstRate) !== Number(existing.gstRate)) {
      changedFields.gstRate = { old: Number(existing.gstRate), new: Number(dto.gstRate) };
    }

    let row: Row = existing;
    if (Object.keys(changedFields).length > 0) {
      row = await this.prisma.product.update({
        where: { id },
        data: {
          hsnCode,
          taxPreference: dto.taxPreference,
          gstRate: dto.gstRate !== undefined ? new Prisma.Decimal(dto.gstRate) : undefined,
          updatedById: user.id,
        },
        select: SELECT,
      });
      await this.audit.log(buildUpdateProductAudit({ companyId, userId: user.id, productId: id, productCode: existing.productCode, changedFields }));
    }
    return this.serialize(row, await loadHsnRates(this.prisma, companyId));
  }
}
