import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BarcodeType, Prisma, ScanAction, ScanResult, ScanSource } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { normalizeBarcode } from './barcode-normalize';
import { CreateBarcodeDto } from './dto/create-barcode.dto';
import { UpdateBarcodeDto } from './dto/update-barcode.dto';
import { ListBarcodesDto } from './dto/list-barcodes.dto';
import { CompanySettingsService } from '../company-settings/company-settings.service';

const LOOKUP_PRODUCT_SELECT = {
  id: true,
  productCode: true,
  description: true,
  uom: true,
  category: true,
  purchasePrice: true,
  sellingPrice: true,
  mrp: true,
  gstRate: true,
  isActive: true,
  thumbnailUrl: true,
  // A template is sold and received as one of its variants, so whoever scans its code is asked which.
  isTemplate: true,
  expiryTracking: true,
  // Mobile 3.4: a scanned serial-numbered product asks for its serials.
  isSerialised: true,
  barcodes: {
    select: { id: true, barcode: true, barcodeType: true, isPrimary: true },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
  },
} satisfies Prisma.ProductSelect;

const DUPLICATE_SCAN_WINDOW_MS = 400;

type BarcodeOfUnit = { productId: string; uomId: string | null; uom: { code: string } | null };

@Injectable()
export class BarcodesService {
  private readonly recentScans = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly companySettings: CompanySettingsService,
  ) {}

  /** True when the same user scanned the same code within the debounce window. */
  private isDuplicateFire(userId: string, code: string, now = Date.now()): boolean {
    const key = `${userId}:${code}`;
    const last = this.recentScans.get(key);
    this.recentScans.set(key, now);
    if (this.recentScans.size > 10_000) {
      for (const [k, t] of this.recentScans) {
        if (now - t > DUPLICATE_SCAN_WINDOW_MS) this.recentScans.delete(k);
      }
    }
    return last !== undefined && now - last < DUPLICATE_SCAN_WINDOW_MS;
  }

  /** Tenant-scoped product access guard */
  private productScope(user: RequestUser): Prisma.ProductWhereInput {
    const companyId = requireCompanyId(user);
    const tenantShopIds = shopIdsForUser(user);
    return {
      plants: {
        some:
          tenantShopIds && tenantShopIds.length > 0
            ? { shopId: { in: tenantShopIds } }
            : { shop: { companyId } },
      },
    };
  }

  /** Resolve a scanned value to a product, logging the scan for audit. */
  async lookup(
    user: RequestUser,
    rawCode: string,
    action: ScanAction = ScanAction.LOOKUP,
    shopId?: string,
    source: ScanSource = ScanSource.API,
  ) {
    const companyId = requireCompanyId(user);
    const code = normalizeBarcode(rawCode);
    if (!code) {
      await this.log(companyId, user.id, rawCode.slice(0, 255), null, action, ScanResult.INVALID, shopId, source);
      throw new BadRequestException('Scanned barcode is empty or invalid');
    }

    const duplicate = this.isDuplicateFire(user.id, code);

    const barcode = await this.prisma.productBarcode.findUnique({
      where: { companyId_barcode: { companyId, barcode: code } },
      include: { product: { select: LOOKUP_PRODUCT_SELECT }, uom: { select: { code: true } } },
    });
    // B3.1d: a barcode on one of the product's units (a box): one of that unit, with the stock units in it.
    const unitOf = await this.unitsOf(barcode ? [barcode] : []);
    const unit = barcode ? unitOf(barcode) : null;

    const product =
      barcode?.product ??
      (await this.prisma.product.findFirst({
        where: { productCode: code, ...this.productScope(user) },
        select: LOOKUP_PRODUCT_SELECT,
      }));

    if (!duplicate) {
      await this.log(
        companyId,
        user.id,
        code,
        product?.id ?? null,
        action,
        product ? ScanResult.FOUND : ScanResult.NOT_FOUND,
        shopId,
        source,
      );
    }

    if (!product) {
      const policy = await this.companySettings.getUnknownBarcodePolicy(companyId);
      return { found: false as const, barcode: code, duplicate, policy };
    }

    return {
      found: true as const,
      barcode: code,
      duplicate,
      matchedType: barcode?.barcodeType ?? null,
      unit,
      product,
    };
  }

  /** For barcodes that were read with the code of their unit: one of that unit, with the stock units in it. Null for a barcode of the stock unit itself. */
  private async unitsOf(barcodes: ReadonlyArray<BarcodeOfUnit>): Promise<(barcode: BarcodeOfUnit) => { code: string; factor: number } | null> {
    const ofUnit = barcodes.flatMap(({ productId, uomId }) => (uomId ? [{ productId, uomId }] : []));
    const rows = ofUnit.length
      ? await this.prisma.productUom.findMany({
          where: { productId: { in: [...new Set(ofUnit.map((b) => b.productId))] }, uomId: { in: [...new Set(ofUnit.map((b) => b.uomId))] } },
          select: { productId: true, uomId: true, factor: true },
        })
      : [];
    const factors = new Map(rows.map((row) => [`${row.productId}:${row.uomId}`, Number(row.factor)]));
    return ({ productId, uomId, uom }) => {
      const factor = uomId ? factors.get(`${productId}:${uomId}`) : undefined;
      return uom && factor !== undefined ? { code: uom.code, factor } : null;
    };
  }

  async listForProduct(user: RequestUser, productId: string) {
    await this.requireProduct(user, productId);
    return this.prisma.productBarcode.findMany({
      where: { productId },
      include: {
        uom: { select: { id: true, code: true } },
        supplier: {
          select: {
            id: true,
            supplierName: true,
          },
        },
      },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
  }

  /** Each row also says the unit it stands for, as a scan does (`lookup`): a phone without a signal knows then how many pieces a box holds. */
  async listAll(user: RequestUser, dto: ListBarcodesDto) {
    const companyId = requireCompanyId(user);
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ProductBarcodeWhereInput = {
      companyId,
    };

    if (dto.barcodeType) {
      where.barcodeType = dto.barcodeType;
    }

    if (dto.supplierId) {
      where.supplierId = dto.supplierId;
    }

    if (dto.search) {
      where.OR = [
        { barcode: { contains: dto.search, mode: 'insensitive' } },
        {
          product: {
            OR: [
              { productCode: { contains: dto.search, mode: 'insensitive' } },
              { description: { contains: dto.search, mode: 'insensitive' } },
            ],
          },
        },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.productBarcode.findMany({
        where,
        include: {
          uom: { select: { code: true } },
          product: {
            select: {
              id: true,
              productCode: true,
              description: true,
            },
          },
          supplier: {
            select: {
              id: true,
              supplierName: true,
            },
          },
        },
        // The id settles the order of barcodes made in the same moment, so that no page repeats or leaves out a row.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.productBarcode.count({ where }),
    ]);

    const unitOf = await this.unitsOf(rows);
    return { items: rows.map(({ uom, ...row }) => ({ ...row, unit: unitOf({ ...row, uom }) })), total, page, limit };
  }

  async create(user: RequestUser, productId: string, dto: CreateBarcodeDto) {
    const companyId = requireCompanyId(user);
    await this.requireProduct(user, productId);

    const value = normalizeBarcode(dto.barcodeValue);
    if (!value) {
      throw new BadRequestException('Barcode value is empty or invalid');
    }
    if (dto.uomId) await this.requireUnit(productId, dto.uomId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // A unit's barcode is never the product's primary one (that is a stock unit's).
        const primary = !dto.uomId && (dto.isPrimary ?? false);
        if (primary) {
          await tx.productBarcode.updateMany({ where: { productId }, data: { isPrimary: false } });
        }
        const created = await tx.productBarcode.create({
          data: {
            productId,
            companyId,
            barcode: value,
            barcodeType: dto.barcodeType ?? BarcodeType.CODE128,
            isPrimary: primary,
            supplierId: dto.supplierId ?? null,
            uomId: dto.uomId ?? null,
          },
        });

        // Audit logging
        await tx.barcodeAuditLog.create({
          data: {
            companyId,
            barcodeId: created.id,
            barcode: value,
            productId,
            action: 'CREATED',
            userId: user.id,
          },
        });

        // History tracking
        await tx.barcodeHistory.create({
          data: {
            companyId,
            barcode: value,
            newProductId: productId,
            userId: user.id,
          },
        });

        return created;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.productBarcode.findUnique({
            where: { companyId_barcode: { companyId, barcode: value } },
            include: { product: { select: { id: true, productCode: true, description: true } } },
        });
        throw new ConflictException(
          existing
            ? `Barcode is already assigned to ${existing.product.productCode} (${existing.product.description})`
            : 'Barcode is already assigned to another product',
        );
      }
      throw err;
    }
  }

  async update(user: RequestUser, id: string, dto: UpdateBarcodeDto) {
    const companyId = requireCompanyId(user);
    const barcode = await this.prisma.productBarcode.findFirst({
      where: { id, companyId },
    });
    if (!barcode) {
      throw new NotFoundException('Barcode not found');
    }

    return await this.prisma.$transaction(async (tx) => {
      const updateData: Prisma.ProductBarcodeUpdateInput = {};
      const auditLogs: Prisma.BarcodeAuditLogCreateInput[] = [];

      if (dto.barcodeType !== undefined && dto.barcodeType !== barcode.barcodeType) {
        updateData.barcodeType = dto.barcodeType;
      }

      if (dto.supplierId !== undefined) {
        const oldSupplierId = barcode.supplierId;
        const newSupplierId = dto.supplierId ?? null;
        if (oldSupplierId !== newSupplierId) {
          updateData.supplier = newSupplierId ? { connect: { id: newSupplierId } } : { disconnect: true };
          if (oldSupplierId) {
            auditLogs.push({
              company: { connect: { id: companyId } },
              barcodeId: barcode.id,
              barcode: barcode.barcode,
              productId: barcode.productId,
              action: 'UNLINKED',
              userId: user.id,
              detail: { type: 'supplier', supplierId: oldSupplierId },
            });
          }
          if (newSupplierId) {
            auditLogs.push({
              company: { connect: { id: companyId } },
              barcodeId: barcode.id,
              barcode: barcode.barcode,
              productId: barcode.productId,
              action: 'LINKED',
              userId: user.id,
              detail: { type: 'supplier', supplierId: newSupplierId },
            });
          }
        }
      }

      if (dto.isPrimary !== undefined && dto.isPrimary !== barcode.isPrimary) {
        updateData.isPrimary = dto.isPrimary;
        if (dto.isPrimary) {
          await tx.productBarcode.updateMany({
            where: { productId: barcode.productId, id: { not: id } },
            data: { isPrimary: false },
          });
        }
        auditLogs.push({
          company: { connect: { id: companyId } },
          barcodeId: barcode.id,
          barcode: barcode.barcode,
          productId: barcode.productId,
          action: 'PRIMARY_CHANGED',
          userId: user.id,
          detail: { oldPrimary: barcode.isPrimary, newPrimary: dto.isPrimary },
        });
      }

      const updated = await tx.productBarcode.update({
        where: { id },
        data: updateData,
        include: {
          product: {
            select: {
              id: true,
              productCode: true,
              description: true,
            },
          },
          supplier: {
            select: {
              id: true,
              supplierName: true,
            },
          },
        },
      });

      for (const log of auditLogs) {
        await tx.barcodeAuditLog.create({ data: log });
      }

      return updated;
    });
  }

  /**
   * Register the product's own productCode as its INTERNAL barcode so every
   * product is scannable even without a supplier barcode. Idempotent.
   */
  async generateInternal(user: RequestUser, productId: string, uomId?: string) {
    const companyId = requireCompanyId(user);
    const product = await this.requireProduct(user, productId);
    // B3.1d: a unit's internal barcode is the product code and the unit (SKU-1-BOX).
    const unitCode = uomId ? await this.requireUnit(productId, uomId) : null;

    const existing = await this.prisma.productBarcode.findFirst({
      where: { productId, barcodeType: BarcodeType.INTERNAL, uomId: uomId ?? null },
    });
    if (existing) return existing;

    const hasPrimary = unitCode ? 1 : await this.prisma.productBarcode.count({ where: { productId, isPrimary: true } });
    const value = unitCode ? normalizeBarcode(`${product.productCode}-${unitCode}`) : product.productCode;
    if (!value) throw new BadRequestException('Could not make a barcode for this unit');
    try {
      return await this.prisma.productBarcode.create({
        data: {
          productId,
          companyId,
          barcode: value,
          barcodeType: BarcodeType.INTERNAL,
          isPrimary: hasPrimary === 0,
          uomId: uomId ?? null,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`The barcode ${value} is already in use`);
      throw err;
    }
  }

  /** B3.1d: the code of one of the product's units (B3.1a), or a refusal. */
  private async requireUnit(productId: string, uomId: string) {
    const unit = await this.prisma.productUom.findUnique({ where: { productId_uomId: { productId, uomId } }, select: { uom: { select: { code: true } } } });
    if (!unit) throw new BadRequestException("The barcode's unit must be one of the product's units");
    return unit.uom.code;
  }

  async remove(user: RequestUser, barcodeId: string) {
    const companyId = requireCompanyId(user);
    const barcode = await this.prisma.productBarcode.findFirst({ where: { id: barcodeId, companyId } });
    if (!barcode) {
      throw new NotFoundException('Barcode not found');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.productBarcode.delete({ where: { id: barcodeId } });

      await tx.barcodeAuditLog.create({
        data: {
          companyId,
          barcodeId: barcode.id,
          barcode: barcode.barcode,
          productId: barcode.productId,
          action: 'DELETED',
          userId: user.id,
        },
      });
    });

    return { deleted: true };
  }

  async markInvalid(
    user: RequestUser,
    rawCode: string,
    action: ScanAction = ScanAction.LOOKUP,
    shopId?: string,
    source: ScanSource = ScanSource.API,
  ) {
    const companyId = requireCompanyId(user);
    const code = normalizeBarcode(rawCode) || rawCode.slice(0, 255);
    await this.log(companyId, user.id, code, null, action, ScanResult.INVALID, shopId, source);
    return { success: true };
  }

  async scanLogs(user: RequestUser, take = 50) {
    const companyId = requireCompanyId(user);
    return this.prisma.scanLog.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(take, 1), 200),
      include: { product: { select: { id: true, productCode: true, description: true } } },
    });
  }

  private async requireProduct(user: RequestUser, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, ...this.productScope(user) },
      select: { id: true, productCode: true },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  private async log(
    companyId: string,
    userId: string,
    barcode: string,
    productId: string | null,
    action: ScanAction,
    result: ScanResult,
    shopId?: string,
    source: ScanSource = ScanSource.API,
  ) {
    try {
      await this.prisma.scanLog.create({
        data: { companyId, shopId: shopId ?? null, barcode, productId, userId, action, result, source },
      });
    } catch {
      /* noop */
    }
  }
}
