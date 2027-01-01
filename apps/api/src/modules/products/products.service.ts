import { randomUUID } from 'crypto';
import { companyIsGuestHouse } from '../../common/business-template';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, ExpiryTracking, Prisma, PurchaseOrderStatus, TaxPreference, TransactionType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { assertShopScope, isShopScopedRole, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { assertCompanyId } from '../../common/utils/assert-company-id';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { shopToday } from '../../common/utils/tenant-today';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { StockService } from '../stock/stock.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { LEDGER_PORT, type LedgerPort } from '../../common/ledger-port/ledger-port';
import { stockValuesByCategory } from '../../common/ledger-port/stock-category';
import { itemTaxFor, loadHsnRates, type HsnRates } from '../../common/tax/item-tax';
import { DocumentNumberService } from '../stock/document-number.service';
import type { ProductSortField, ProductStockStatus, SortDirection } from './dto/list-products.dto';
import { DocumentSeriesService } from '../document-series/document-series.service';
import { SubscriptionService } from '../billing/subscription.service';
import { AuditService } from '../audit/audit.service';
import { BulkInventoryDto, BulkInventoryRowDto } from './dto/bulk-inventory.dto';
import { BulkProductUpsertDto, BulkProductUpsertRowDto } from './dto/bulk-product-upsert.dto';
import { ProductImageStorageService } from '../../common/upload/product-image-storage.service';
import { CreateProductDto } from './dto/create-product.dto';
import { ProductLevelsDto } from './dto/product-levels.dto';
import { ProductPlantDto } from './dto/product-plant.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import {
  buildCreateProductAudit,
  buildUpdateProductAudit,
  buildDeleteProductAudit,
  type ProductChangedFields,
} from '../../common/state-machines/product-audit';
import { customFieldsInput } from '../../common/config/custom-field-values';
import { withCustomFieldFilter } from '../../common/config/custom-field-values';
import { expiryDay, normalizeUom } from './product-normalize';
import { gstCategoryRulesPayload, suggestGstRate } from '../../common/gst/category-gst-rules';
import { holdSave, rememberSave, replayOr, savedId, saveSlot, type SaveSlot } from '../../common/utils/saves';

export type GstCategoryChange = {
  id: string;
  productCode: string;
  description: string;
  category: string;
  from: number;
  to: number;
  label: string;
};

export type GstCategoryApplyResult = {
  dryRun: boolean;
  total: number;
  changed: number;
  unchanged: number;
  changes: GstCategoryChange[];
};

const PRODUCT_INCLUDE = {
  plants: {
    include: { storageLocation: { select: { id: true, code: true, name: true } } },
    orderBy: [{ shopId: 'asc' }],
  },
  specifications: { orderBy: [{ sortOrder: 'asc' }] },
} satisfies Prisma.ProductInclude;

type ProductRow = Prisma.ProductGetPayload<{ include: typeof PRODUCT_INCLUDE }>;

type BulkUpsertRowStatus = 'created' | 'updated' | 'validated' | 'failed';

type BulkUpsertRowResult = {
  row: number;
  status: BulkUpsertRowStatus;
  action: 'create' | 'update';
  productCode: string;
  shopNumber: string;
  message: string;
  warnings: string[];
  /** The product made (a created row of a real run). */
  productId?: string;
};

/**
 * Bulk imports run thousands of rows in one transaction; Prisma's default
 * 5s interactive timeout would close it partway and fail every later row.
 */
const BULK_TX_OPTIONS = { timeout: 120_000, maxWait: 10_000 } as const;

/**
 * The placeholder products PO and POS service lines are booked against (one per shop, code SVC-…).
 * They hold no stock, so product lists and their counts leave them out.
 */
export const SERVICE_PLACEHOLDER_DESCRIPTIONS = ['Service line (PO)', 'Service line (POS)'];
export const SERVICE_PLACEHOLDER_WHERE: Prisma.ProductWhereInput = {
  productCode: { startsWith: 'SVC-' },
  description: { in: SERVICE_PLACEHOLDER_DESCRIPTIONS },
};

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly subscriptions: SubscriptionService,
    private readonly numbers: DocumentNumberService,
    private readonly series: DocumentSeriesService,
    private readonly images: ProductImageStorageService,
    private readonly audit: AuditService,
    private readonly valuation: StockValuationService,
    @Inject(LEDGER_PORT) private readonly ledger: LedgerPort,
  ) {}

  /**
   * Validate every plant assignment in the payload against the requesting
   * user's scope and the storage-location -> shop relationship. Throws on the
   * first violation so the caller can surface the message verbatim.
   */
  private async validateAssignments(
    user: RequestUser,
    plants: ProductPlantDto[],
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    if (plants.length === 0) {
      throw new BadRequestException('At least one plant assignment is required');
    }
    const seenShops = new Set<string>();
    const locationIds = [...new Set(plants.map((plant) => plant.storageLocationId).filter((id): id is string => Boolean(id)))];
    const locations = locationIds.length
      ? await tx.storageLocation.findMany({ where: { id: { in: locationIds } }, select: { id: true, shopId: true } })
      : [];
    const shopOfLocation = new Map(locations.map((location) => [location.id, location.shopId]));
    for (const plant of plants) {
      if (seenShops.has(plant.shopId)) {
        throw new BadRequestException('Duplicate plant assignment');
      }
      seenShops.add(plant.shopId);
      assertShopScope(user, plant.shopId);
      if (
        plant.maxStockLevel !== undefined &&
        Number(plant.maxStockLevel) < Number(plant.minStockLevel ?? 0)
      ) {
        throw new BadRequestException('Max stock level must be greater than or equal to min stock level');
      }
      if (plant.storageLocationId) {
        if (shopOfLocation.get(plant.storageLocationId) !== plant.shopId) {
          throw new BadRequestException('Invalid storage location for selected plant');
        }
      }
    }
  }

  /**
   * The stored expiry day (YYYY-MM-DD) for a plant's expiry, accepting both a
   * plain date and a full ISO timestamp; null when none is given.
   */
  private plantExpiryDay(plant: Pick<ProductPlantDto, 'expiryDate'>): string | null {
    const raw = typeof plant.expiryDate === 'string' ? plant.expiryDate.trim() : '';
    if (!raw) return null;
    const day = expiryDay(raw);
    if (!day) throw new BadRequestException(`Invalid expiry date: ${raw} (use YYYY-MM-DD)`);
    return day;
  }

  private plantBatchExpiryFields(plant: Pick<ProductPlantDto, 'batchNumber' | 'expiryDate'>) {
    const batchNumber = plant.batchNumber?.trim() || null;
    const day = this.plantExpiryDay(plant);
    return {
      batchNumber,
      expiryDate: day ? new Date(`${day}T00:00:00.000Z`) : null,
    };
  }

  /**
   * Opening stock posted for a new assignment of a product whose expiry dates are MANDATORY must carry its batch and
   * expiry. Other products may give either or neither (most goods never expire). Only new assignments post opening
   * stock, which only the service knows.
   */
  private assertOpeningBatch(plant: ProductPlantDto, tracking: ExpiryTracking) {
    if (tracking !== ExpiryTracking.MANDATORY || Number(plant.openingStock ?? 0) <= 0) return;
    if (!plant.batchNumber?.trim() || !this.plantExpiryDay(plant)) {
      throw new BadRequestException(
        'This product’s expiry dates are required: give the batch number and expiry date of its opening stock',
      );
    }
  }

  private openingStockRemarks(plant: Pick<ProductPlantDto, 'batchNumber' | 'expiryDate'>): string {
    const batchNumber = plant.batchNumber?.trim();
    const expiryDate = this.plantExpiryDay(plant);
    const parts = ['Opening stock'];
    if (batchNumber) parts.push(`batch:${batchNumber}`);
    if (expiryDate) parts.push(`expiry:${expiryDate}`);
    return parts.join(' | ');
  }

  /** Decode the per-plant decimals returned by Prisma into plain numbers. */
  private decoratePlant<
    T extends {
      openingStock: Prisma.Decimal;
      minStockLevel: Prisma.Decimal;
      maxStockLevel: Prisma.Decimal | null;
      reorderQty: Prisma.Decimal | null;
      batchNumber?: string | null;
      expiryDate?: Date | null;
    },
  >(plant: T) {
    return {
      ...plant,
      openingStock: Number(plant.openingStock),
      minStockLevel: Number(plant.minStockLevel),
      maxStockLevel: plant.maxStockLevel == null ? null : Number(plant.maxStockLevel),
      reorderQty: plant.reorderQty == null ? null : Number(plant.reorderQty),
      batchNumber: plant.batchNumber ?? null,
      expiryDate: plant.expiryDate ? plant.expiryDate.toISOString().slice(0, 10) : null,
    };
  }

  /**
   * The GST a document charges for the product when its line gives no rate: its
   * HSN code's rate and cess (GST setup), else its own rate. Order and quote
   * editors price lines with it, the same way the server prices invoices and POS sales.
   */
  private effectiveTax(product: { hsnCode: string | null; gstRate: Prisma.Decimal }, hsnRates: HsnRates) {
    const tax = itemTaxFor(hsnRates, { hsnCode: product.hsnCode, productRate: product.gstRate });
    return {
      effectiveGstRate: tax.gstRate.toString(),
      effectiveCessRate: tax.cessRate.toString(),
      effectiveCessPerUnit: tax.cessPerUnit.toString(),
      gstRateSource: tax.source,
    };
  }

  private serializeProduct(product: ProductRow) {
    return {
      ...product,
      purchasePrice: Number(product.purchasePrice),
      sellingPrice: Number(product.sellingPrice),
      mrp: product.mrp === null || product.mrp === undefined ? null : Number(product.mrp),
      gstRate: Number(product.gstRate ?? 0),
      plants: product.plants.map((plant) => this.decoratePlant(plant)),
    };
  }

  /** How a made code begins: the category's own prefix, as in the website's form, else the category's first three letters. */
  private async skuPrefixForCategory(tx: Prisma.TransactionClient, companyId: string, category: string): Promise<string> {
    const name = category.trim();
    const own = name
      ? await tx.productCategory.findFirst({ where: { companyId, deletedAt: null, name: { equals: name, mode: 'insensitive' } }, select: { skuPrefix: true } })
      : null;
    if (own?.skuPrefix.trim()) return own.skuPrefix.trim().toUpperCase();
    const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return (letters.slice(0, 3) || 'PRD').padEnd(3, 'X');
  }

  /**
   * Codes are made by one request at a time in a company, until its products are saved: two people adding at once would
   * get the same code. Always before `assertSkuLimit`, which has a lock of its own, so that no two requests wait for each other.
   */
  private async lockProductCodes(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`product-code:${companyId}`}, 0))`;
  }

  /** The caller holds `lockProductCodes`, unless it only previews. */
  private async nextGeneratedProductCode(
    tx: Prisma.TransactionClient,
    companyId: string,
    category: string,
    reservedCodes: Set<string>,
    knownPrefixes: Map<string, string>,
  ) {
    let prefix = knownPrefixes.get(category);
    if (!prefix) {
      prefix = await this.skuPrefixForCategory(tx, companyId, category);
      knownPrefixes.set(category, prefix);
    }
    // Highest numeric suffix in SQL: sorting codes as text puts PRE1000 below
    // PRE999, so a "top N by code" scan would restart the sequence.
    const [{ max }] = await tx.$queryRaw<Array<{ max: bigint | null }>>`
      SELECT MAX(CAST(substring(product_code FROM ${prefix.length + 1}::int) AS bigint)) AS max
      FROM products
      WHERE company_id = ${companyId}::uuid
        AND left(product_code, ${prefix.length}) = ${prefix}
        AND substring(product_code FROM ${prefix.length + 1}::int) ~ '^[0-9]{1,15}$'
    `;
    const known = new Set(
      [...reservedCodes].map((value) => value.trim().toUpperCase()).filter(Boolean),
    );
    let sequence = max != null ? Number(max) + 1 : 1;
    for (const code of known) {
      if (!code.startsWith(prefix)) continue;
      const suffix = code.slice(prefix.length);
      if (/^\d+$/.test(suffix)) {
        sequence = Math.max(sequence, Number(suffix) + 1);
      }
    }
    while (sequence < Number.MAX_SAFE_INTEGER) {
      const nextCode = `${prefix}${String(sequence).padStart(3, '0')}`;
      if (!known.has(nextCode)) {
        reservedCodes.add(nextCode);
        return nextCode;
      }
      sequence += 1;
    }
    const fallback = `${prefix}${Date.now().toString().slice(-6)}`;
    reservedCodes.add(fallback);
    return fallback;
  }

  private async resolveGeneratedProductCode(
    tx: Prisma.TransactionClient,
    companyId: string,
    shopId: string,
    category: string,
    reservedCodes: Set<string>,
    /** The prefixes found so far, by category: an import asks for the same few again and again. */
    knownPrefixes: Map<string, string>,
  ) {
    const config = await this.series.resolveEffectiveConfigInTx(tx, companyId, shopId, 'PRD');
    if (config.useCategoryPrefix) {
      return this.nextGeneratedProductCode(tx, companyId, category, reservedCodes, knownPrefixes);
    }
    return this.numbers.nextConfiguredShopScopedNumber(tx, {
      shopId,
      docType: 'PRD',
      date: new Date(),
    });
  }

  /**
   * Ids of the company's products with a plant in `shopIds` whose stock there
   * matches `status`. Balances follow StockService.buildStockBalanceMap: the
   * net ledger movement per shop where ledger rows exist, else stock_summary.
   * The minimum is the sum of the plants' min_stock_level in scope.
   */
  private async productIdsByStockStatus(
    companyId: string,
    shopIds: string[],
    status: ProductStockStatus,
  ): Promise<string[]> {
    if (shopIds.length === 0) return [];
    const shops = Prisma.sql`ARRAY[${Prisma.join(shopIds.map((id) => Prisma.sql`${id}::uuid`))}]::uuid[]`;
    const condition =
      status === 'out_of_stock'
        ? Prisma.sql`COALESCE(b.qty, 0) <= 0`
        : status === 'low_stock'
          ? Prisma.sql`COALESCE(b.qty, 0) > 0 AND pl.min_level > 0 AND COALESCE(b.qty, 0) <= pl.min_level`
          : status === 'available'
            ? Prisma.sql`COALESCE(b.qty, 0) > 0`
            : Prisma.sql`COALESCE(b.qty, 0) > 0 AND NOT (pl.min_level > 0 AND COALESCE(b.qty, 0) <= pl.min_level)`;
    // Available (the till): a template holds no stock itself, so it is available when a variant is.
    const templates =
      status === 'available'
        ? Prisma.sql`UNION SELECT p.template_id AS id FROM products p JOIN matched m ON m.id = p.id WHERE p.template_id IS NOT NULL`
        : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      WITH plants AS (
        SELECT pp.product_id, SUM(pp.min_stock_level) AS min_level
        FROM product_plants pp
        JOIN products p ON p.id = pp.product_id
        WHERE p.company_id = ${companyId}::uuid AND pp.shop_id = ANY(${shops})
        GROUP BY pp.product_id
      ),
      ledger AS (
        SELECT product_id, shop_id, SUM(in_qty) - SUM(out_qty) AS qty
        FROM stock_ledger
        WHERE shop_id = ANY(${shops}) AND product_id IN (SELECT product_id FROM plants)
        GROUP BY product_id, shop_id
      ),
      summary AS (
        SELECT product_id, shop_id, current_stock AS qty
        FROM stock_summary
        WHERE shop_id = ANY(${shops}) AND product_id IN (SELECT product_id FROM plants)
      ),
      balance AS (
        SELECT COALESCE(l.product_id, s.product_id) AS product_id, SUM(COALESCE(l.qty, s.qty)) AS qty
        FROM ledger l
        FULL OUTER JOIN summary s ON s.product_id = l.product_id AND s.shop_id = l.shop_id
        GROUP BY 1
      ),
      matched AS (
        SELECT pl.product_id AS id
        FROM plants pl
        LEFT JOIN balance b ON b.product_id = pl.product_id
        WHERE ${condition}
      )
      SELECT id FROM matched
      ${templates}
    `);
    return rows.map((r) => r.id);
  }

  private async buildStockBalanceMap(
    tx: Prisma.TransactionClient | PrismaService,
    productIds: string[],
    shopIds?: string[],
  ) {
    return this.stock.buildStockBalanceMap(tx, productIds, shopIds);
  }

  /**
   * B3.2b: each product's stock in one shop, else across the person's shops (the company's for a
   * company-wide role), as the product list counts it.
   */
  async stockByProduct(user: RequestUser, productIds: string[], shopId?: string) {
    if (shopId) await verifyShopInTenant(this.prisma, user, shopId);
    const tenantShopIds = shopIdsForUser(user);
    const shopIds = shopId ? [shopId] : tenantShopIds && tenantShopIds.length > 0 ? tenantShopIds : undefined;
    const balances = await this.buildStockBalanceMap(this.prisma, productIds, shopIds);
    const totals = new Map<string, number>();
    for (const [key, balance] of balances.entries()) {
      const productId = key.split(':')[0];
      totals.set(productId, (totals.get(productId) ?? 0) + balance);
    }
    return totals;
  }

  private async getAccessibleShops(
    user: RequestUser,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const tenantShopIds = shopIdsForUser(user);
    const companyId = requireCompanyId(user);
    return tx.shop.findMany({
      where:
        tenantShopIds && tenantShopIds.length > 0
          ? { id: { in: tenantShopIds } }
          : { companyId },
      select: { id: true, shopNumber: true, shopName: true },
      orderBy: [{ shopNumber: 'asc' }],
    });
  }

  private resolveShopForImportRow(
    user: RequestUser,
    row: BulkProductUpsertRowDto,
    shops: Array<{ id: string; shopNumber: string; shopName: string }>,
  ) {
    if (!row.shopNumber?.trim()) {
      if (!user.shopId) {
        throw new Error('Shop / plant is required');
      }
      const fallback = shops.find((shop) => shop.id === user.shopId);
      if (!fallback) {
        throw new Error('Selected plant is outside your access scope');
      }
      return fallback;
    }

    const lookup = row.shopNumber.trim().toLowerCase();
    const match = shops.find((shop) => {
      const combined = `${shop.shopNumber} - ${shop.shopName}`.toLowerCase();
      return (
        shop.shopNumber.toLowerCase() === lookup ||
        shop.shopName.toLowerCase() === lookup ||
        combined === lookup ||
        combined.replace(/\s+/g, ' ') === lookup.replace(/\s+/g, ' ')
      );
    });
    if (!match) {
      throw new Error(`Plant not found or not accessible: ${row.shopNumber}`);
    }
    assertShopScope(user, match.id);
    return match;
  }

  async list(
    user: RequestUser,
    query: {
      shop_id?: string;
      category?: string;
      is_active?: boolean;
      search?: string;
      page?: number;
      limit?: number;
      company_catalog?: boolean;
      cf?: string;
      stock_status?: ProductStockStatus;
      sort_by?: ProductSortField;
      sort_dir?: SortDirection;
      /** B3.2b: leave out variants (a template stands for them; the till opens its grid). */
      hide_variants?: boolean;
    },
  ) {
    const limit = query.limit ? Math.min(500, Math.max(1, query.limit)) : clampTake(query.limit);
    const page = query.page && query.page > 0 ? query.page : 1;
    const skip = (page - 1) * limit;
    const companyId = requireCompanyId(user);
    const shopId = query.shop_id;
    if (query.shop_id) await verifyShopInTenant(this.prisma, user, query.shop_id);
    const tenantShopIds = shopIdsForUser(user);
    const plantScope = query.company_catalog
      ? { shop: { companyId } }
      : shopId != null
        ? { shopId }
        : tenantShopIds && tenantShopIds.length > 0
          ? { shopId: { in: tenantShopIds } }
          : { shop: { companyId } };

    const where: Prisma.ProductWhereInput = {
      // The per-shop placeholders that PO and POS service lines are booked against are not products.
      NOT: SERVICE_PLACEHOLDER_WHERE,
      ...(query.category ? { category: query.category } : {}),
      ...(query.is_active !== undefined ? { isActive: query.is_active } : {}),
      ...(query.hide_variants ? { templateId: null } : {}),
      ...(query.search?.trim()
        ? {
            OR: [
              { productCode: { contains: query.search.trim(), mode: 'insensitive' } },
              { description: { contains: query.search.trim(), mode: 'insensitive' } },
              { brand: { contains: query.search.trim(), mode: 'insensitive' } },
              // By its beginning only: most barcodes have a short number such as 100 somewhere inside.
              { barcodes: { some: { barcode: { startsWith: query.search.trim(), mode: 'insensitive' } } } },
            ],
          }
        : {}),
      ...(plantScope ? { plants: { some: plantScope } } : {}),
    };

    // Stock level is computed (ledger/summary), so resolve the matching ids
    // first and page through those; totals and pages stay correct.
    if (query.stock_status) {
      // B6.1a-3: a shop-scoped person's stock status covers their shops, even listing the company catalog.
      const statusShopIds = query.company_catalog && !isShopScopedRole(user.role)
        ? (await this.prisma.shop.findMany({ where: { companyId }, select: { id: true } })).map((s) => s.id)
        : shopId
          ? [shopId]
          : tenantShopIds && tenantShopIds.length > 0
            ? tenantShopIds
            : (await this.prisma.shop.findMany({ where: { companyId }, select: { id: true } })).map((s) => s.id);
      const ids = await this.productIdsByStockStatus(companyId, statusShopIds, query.stock_status);
      where.id = { in: ids };
    }

    const filtered = withCustomFieldFilter(where, query.cf) as Prisma.ProductWhereInput;
    // The id tie-break keeps pages stable when many rows share the sorted value.
    const orderBy: Prisma.ProductOrderByWithRelationInput[] = query.sort_by
      ? [{ [query.sort_by]: query.sort_dir ?? 'asc' }, { id: 'asc' }]
      : [{ createdAt: 'desc' }, { id: 'asc' }];
    const [products, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where: filtered,
        skip,
        take: limit,
        orderBy,
        include: PRODUCT_INCLUDE,
      }),
      this.prisma.product.count({ where: filtered }),
    ]);

    const productIds = products.map((p) => p.id);
    const scopedShopIds = shopId
      ? [shopId]
      : tenantShopIds && tenantShopIds.length > 0
        ? tenantShopIds
        : undefined;
    const [balances, hsnRates] = await Promise.all([this.buildStockBalanceMap(this.prisma, productIds, scopedShopIds), loadHsnRates(this.prisma, companyId)]);
    const stockByProduct = new Map<string, Record<string, number>>();
    for (const [key, balance] of balances.entries()) {
      const [productId, balanceShopId] = key.split(':');
      const map = stockByProduct.get(productId) ?? {};
      map[balanceShopId] = balance;
      stockByProduct.set(productId, map);
    }

    // B3.5a: stock held for confirmed sales orders (dispatch module), in the same shops.
    const reservedRows = productIds.length
      ? await this.prisma.stockSummary.findMany({ where: { productId: { in: productIds }, reservedQty: { gt: 0 }, ...(scopedShopIds ? { shopId: { in: scopedShopIds } } : {}) }, select: { productId: true, reservedQty: true } })
      : [];
    const reservedByProduct = new Map<string, number>();
    for (const row of reservedRows) reservedByProduct.set(row.productId, (reservedByProduct.get(row.productId) ?? 0) + Number(row.reservedQty));

    return {
      data: products.map((product) => {
        const stockByShop = stockByProduct.get(product.id) ?? {};
        const totalStock = Object.values(stockByShop).reduce((acc, n) => acc + n, 0);
        // currentStock collapses to "the filtered shop's stock" when a
        // shop filter is active, otherwise the sum across all plants.
        const currentStock = shopId ? stockByShop[shopId] ?? 0 : totalStock;
        const reservedStock = reservedByProduct.get(product.id) ?? 0;
        return {
          ...this.serializeProduct(product),
          ...this.effectiveTax(product, hsnRates),
          stockByShop,
          totalStock,
          currentStock,
          reservedStock,
          availableStock: currentStock - reservedStock,
        };
      }),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  /**
   * Without a code in `dto` the product gets the next one of the company's series; `generateCode` does so whatever it holds.
   * With an `idempotencyKey`, a send again gives back the product the first one made.
   */
  async create(user: RequestUser, dto: CreateProductDto, options: { generateCode?: boolean; idempotencyKey?: string } = {}) {
    const slot = saveSlot('product', user, options.idempotencyKey);
    return replayOr(() => this.madeBefore(user, slot), () => this.createNew(user, dto, options, slot));
  }

  private async madeBefore(user: RequestUser, slot: SaveSlot | undefined) {
    if (!slot) return null;
    const row = await this.prisma.$transaction(async (tx) => {
      const id = await savedId(tx, slot);
      return id ? tx.product.findFirst({ where: { id, companyId: requireCompanyId(user) }, include: PRODUCT_INCLUDE }) : null;
    });
    return row ? this.serializeProduct(row) : null;
  }

  private async createNew(user: RequestUser, dto: CreateProductDto, options: { generateCode?: boolean }, slot: SaveSlot | undefined) {
    if (Number(dto.sellingPrice) < Number(dto.purchasePrice)) {
      // Spec: warn, don't block. Surfaced via response interceptor in the
      // future; today we silently accept.
    }
    await this.validateAssignments(user, dto.plants);
    // Every assignment is new on create, whatever `id` a client sends.
    dto.plants.forEach((plant) => this.assertOpeningBatch(plant, dto.expiryTracking ?? ExpiryTracking.OPTIONAL));
    const companyId = requireCompanyId(user);
    // With no rate given, the Guest house template starts a product at 0% GST; everyone else gets the suggested rate.
    const defaultGstRate = dto.gstRate ?? ((await companyIsGuestHouse(this.prisma, companyId)) ? 0 : suggestGstRate(dto).rate);

    return this.prisma.$transaction(async (tx) => {
      const held = await holdSave(tx, slot);
      if (held) return this.serializeProduct(await tx.product.findUniqueOrThrow({ where: { id: held }, include: PRODUCT_INCLUDE }));
      const sentCode = options.generateCode ? undefined : dto.productCode;
      if (!sentCode) await this.lockProductCodes(tx, companyId);
      // In the creating transaction, so concurrent creates can't both pass the limit.
      await this.subscriptions.assertSkuLimit(companyId, tx);
      const productCode =
        sentCode || (await this.resolveGeneratedProductCode(tx, companyId, dto.plants[0]?.shopId ?? user.shopId ?? '', dto.category, new Set(), new Map()));
      const product = await tx.product.create({
        data: {
          customFields: customFieldsInput(dto.customFields),
          companyId,
          productCode,
          description: dto.description,
          uom: dto.uom,
          category: dto.category,
          hsnCode: dto.hsnCode ?? null,
          materialGroup: dto.materialGroup ?? null,
          drawingReference: dto.drawingReference ?? null,
          brand: dto.brand ?? null,
          taxPreference: dto.taxPreference ?? TaxPreference.TAXABLE,
          // An explicit rate from the client wins; otherwise the default above.
          gstRate: new Prisma.Decimal(defaultGstRate),
          purchasePrice: new Prisma.Decimal(dto.purchasePrice),
          sellingPrice: new Prisma.Decimal(dto.sellingPrice),
          mrp: dto.mrp === undefined || dto.mrp === null ? null : new Prisma.Decimal(dto.mrp),
          isSerialised: dto.isSerialised ?? false,
          ...(dto.expiryTracking ? { expiryTracking: dto.expiryTracking } : {}),
          warrantyMonths: dto.warrantyMonths ?? null,
          isActive: dto.isActive ?? true,
          createdById: user.id,
          plants: {
            create: dto.plants.map((plant) => ({
              shopId: plant.shopId,
              storageLocationId: plant.storageLocationId ?? null,
              openingStock: new Prisma.Decimal(plant.openingStock ?? 0),
              ...this.plantBatchExpiryFields(plant),
              minStockLevel: new Prisma.Decimal(plant.minStockLevel ?? 0),
              maxStockLevel:
                plant.maxStockLevel === undefined ? null : new Prisma.Decimal(plant.maxStockLevel),
              reorderQty:
                plant.reorderQty === undefined ? null : new Prisma.Decimal(plant.reorderQty),
              isActive: plant.isActive ?? true,
              createdById: user.id,
            })),
          },
          specifications: dto.specifications?.length
            ? {
                create: dto.specifications.map((spec, index) => ({
                  label: spec.label,
                  value: spec.value,
                  sortOrder: index,
                })),
              }
            : undefined,
        },
        include: PRODUCT_INCLUDE,
      });

      for (const plant of dto.plants) {
        if (Number(plant.openingStock ?? 0) > 0) {
          await this.postOpeningStock(tx, user, {
            ref: `OPENING-${product.productCode}-${plant.shopId.slice(0, 8)}`,
            shopId: plant.shopId,
            productId: product.id,
            qty: Number(plant.openingStock),
            unitCost: product.purchasePrice,
            remarks: this.openingStockRemarks(plant),
          });
        }
      }

      await this.audit.log(
        buildCreateProductAudit({
          companyId: requireCompanyId(user),
          userId: user.id,
          productId: product.id,
          productCode: product.productCode,
          description: product.description,
        }),
        tx,
      );
      await rememberSave(tx, slot, product.id);

      return this.serializeProduct(product);
    });
  }

  /**
   * Suggest PO line values for a low-stock product: qty from plant thresholds,
   * supplier/rate from the most recent non-cancelled PO for the same shop.
   */
  async reorderSuggestion(user: RequestUser, id: string, shop_id?: string) {
    const product = await this.get(user, id);
    const shopId = shop_id ?? user.shopId;
    if (!shopId) {
      throw new BadRequestException('shop_id is required when ordering for a product');
    }
    assertShopScope(user, shopId);

    const plant = product.plants.find((p) => p.shopId === shopId && p.isActive);
    if (!plant) {
      throw new BadRequestException('Product is not assigned to the selected plant');
    }

    const summary = await this.prisma.stockSummary.findUnique({
      where: { shopId_productId: { shopId, productId: id } },
      select: { currentStock: true },
    });
    const currentStock = Number(summary?.currentStock ?? 0);
    const minStockLevel = plant.minStockLevel;
    const gap = Math.max(0, minStockLevel - currentStock);
    const reorderQty = plant.reorderQty != null && plant.reorderQty > 0 ? plant.reorderQty : gap;
    const orderQty = Math.max(gap, reorderQty, 1);

    const lastLine = await this.prisma.purchaseOrderItem.findFirst({
      where: {
        productId: id,
        header: {
          shopId,
          status: { not: PurchaseOrderStatus.CANCELLED },
        },
      },
      orderBy: { header: { createdAt: 'desc' } },
      include: {
        header: { select: { supplier: true, poNumber: true, poDate: true } },
      },
    });

    const supplier = lastLine?.header.supplier?.trim() ?? null;
    const rate = lastLine ? Number(lastLine.rate) : product.purchasePrice;

    return {
      productId: id,
      shopId,
      productCode: product.productCode,
      description: product.description,
      supplier,
      rate,
      orderQty,
      currentStock,
      minStockLevel,
      suggestedQty: gap,
      hasPriorOrder: !!lastLine,
      lastPoNumber: lastLine?.header.poNumber ?? null,
    };
  }

  async get(user: RequestUser, id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: PRODUCT_INCLUDE,
    });
    if (!product) throw new NotFoundException('Product not found');
    const tenantShopIds = shopIdsForUser(user);
    if (tenantShopIds) {
      const tenantShopSet = new Set(tenantShopIds);
      const accessible = product.plants.some((plant) => tenantShopSet.has(plant.shopId));
      if (!accessible) throw new NotFoundException('Product not found');
    }
    // Same stock decoration as list() so detail screens can show the
    // per-warehouse breakdown without a second round-trip.
    const balances = await this.buildStockBalanceMap(
      this.prisma,
      [product.id],
      tenantShopIds && tenantShopIds.length > 0 ? tenantShopIds : undefined,
    );
    const stockByShop: Record<string, number> = {};
    for (const [key, balance] of balances.entries()) {
      const [, balanceShopId] = key.split(':');
      stockByShop[balanceShopId] = balance;
    }
    const totalStock = Object.values(stockByShop).reduce((acc, n) => acc + n, 0);
    const hsnRates = await loadHsnRates(this.prisma, product.companyId);
    return {
      ...this.serializeProduct(product),
      ...this.effectiveTax(product, hsnRates),
      stockByShop,
      totalStock,
      currentStock: user.shopId ? stockByShop[user.shopId] ?? 0 : totalStock,
    };
  }

  async setImage(user: RequestUser, id: string, file: Express.Multer.File) {
    // get() applies tenant/shop scoping and throws NotFound on miss.
    const product = await this.get(user, id);
    const stored = await this.images.store(id, file, requireCompanyId(user));
    const updated = await this.prisma.product.update({
      where: { id },
      data: { imageUrl: stored.imageUrl, thumbnailUrl: stored.thumbnailUrl },
      include: PRODUCT_INCLUDE,
    });
    // Old files are orphaned once the record points elsewhere; remove them.
    await this.images.remove([product.imageUrl, product.thumbnailUrl], requireCompanyId(user));
    return this.serializeProduct(updated);
  }

  async removeImage(user: RequestUser, id: string) {
    const product = await this.get(user, id);
    const updated = await this.prisma.product.update({
      where: { id },
      data: { imageUrl: null, thumbnailUrl: null },
      include: PRODUCT_INCLUDE,
    });
    await this.images.remove([product.imageUrl, product.thumbnailUrl], requireCompanyId(user));
    return this.serializeProduct(updated);
  }

  async update(user: RequestUser, id: string, dto: UpdateProductDto) {
    const existing = await this.prisma.product.findUnique({
      where: { id },
      include: { plants: true, specifications: true },
    });
    if (!existing) throw new NotFoundException('Product not found');

    // The caller must already reach the product through one of its shops,
    // also when it sends new plant assignments (otherwise it could attach its
    // own shop to another tenant's product and rewrite it).
    const tenantShopIds = shopIdsForUser(user);
    if (tenantShopIds) {
      const tenantShopSet = new Set(tenantShopIds);
      const accessible = existing.plants.some((plant) => tenantShopSet.has(plant.shopId));
      if (!accessible) throw new NotFoundException('Product not found');
    }
    if (dto.plants) {
      await this.validateAssignments(user, dto.plants);
      const existingByShop = new Map(existing.plants.map((plant) => [plant.shopId, plant]));
      for (const incoming of dto.plants) {
        const prior = existingByShop.get(incoming.shopId);
        // An `id` names the assignment being edited; it must be this product's
        // assignment for the same plant. Otherwise the row would be treated as a
        // new assignment and post its opening stock a second time.
        if (incoming.id && prior?.id !== incoming.id) {
          throw new BadRequestException(
            'Plant assignment does not match this product and plant. Reload the product and try again.',
          );
        }
        // Only new assignments post opening stock, so only they need batch and
        // expiry; existing ones (including older ones saved without either) stay editable.
        if (!prior) this.assertOpeningBatch(incoming, dto.expiryTracking ?? existing.expiryTracking);
      }
    }

    // A saved GST rate changes only when the edit sends one: renaming or recategorising a product
    // keeps it (a rate set on purpose must not move with a typo fix). New products get a suggestion.

    return this.prisma.$transaction(async (tx) => {
      const changedFields: ProductChangedFields = {};

      // Optional text fields: absent keeps the stored value; null or blank
      // clears it (the edit form sends null for a field the user emptied).
      const optionalText = (value: string | null | undefined) =>
        value === undefined ? undefined : value?.trim() ? value : null;
      const hsnCode = optionalText(dto.hsnCode);
      const materialGroup = optionalText(dto.materialGroup);
      const drawingReference = optionalText(dto.drawingReference);
      const brand = optionalText(dto.brand);

      // Track changes for audit
      if (dto.productCode !== undefined && dto.productCode !== existing.productCode) {
        changedFields.productCode = { old: existing.productCode, new: dto.productCode };
      }
      if (dto.description !== undefined && dto.description !== existing.description) {
        changedFields.description = { old: existing.description, new: dto.description };
      }
      // Case-only differences (legacy PCS -> pcs) are canonicalisation, not an edit.
      if (dto.uom !== undefined && dto.uom !== normalizeUom(existing.uom)) {
        changedFields.uom = { old: existing.uom, new: dto.uom };
      }
      if (dto.category !== undefined && dto.category !== existing.category) {
        changedFields.category = { old: existing.category, new: dto.category ?? null };
      }
      if (hsnCode !== undefined && hsnCode !== existing.hsnCode) {
        changedFields.hsnCode = { old: existing.hsnCode, new: hsnCode };
      }
      if (materialGroup !== undefined && materialGroup !== existing.materialGroup) {
        changedFields.materialGroup = { old: existing.materialGroup, new: materialGroup };
      }
      if (drawingReference !== undefined && drawingReference !== existing.drawingReference) {
        changedFields.drawingReference = {
          old: existing.drawingReference,
          new: drawingReference,
        };
      }
      if (brand !== undefined && brand !== existing.brand) {
        changedFields.brand = { old: existing.brand, new: brand };
      }
      if (dto.taxPreference !== undefined && dto.taxPreference !== existing.taxPreference) {
        changedFields.taxPreference = { old: existing.taxPreference, new: dto.taxPreference };
      }
      if (dto.gstRate !== undefined && Number(dto.gstRate) !== Number(existing.gstRate)) {
        changedFields.gstRate = { old: Number(existing.gstRate), new: Number(dto.gstRate) };
      }
      if (
        dto.purchasePrice !== undefined &&
        Number(dto.purchasePrice) !== Number(existing.purchasePrice)
      ) {
        changedFields.purchasePrice = {
          old: Number(existing.purchasePrice),
          new: Number(dto.purchasePrice),
        };
      }
      if (
        dto.sellingPrice !== undefined &&
        Number(dto.sellingPrice) !== Number(existing.sellingPrice)
      ) {
        changedFields.sellingPrice = {
          old: Number(existing.sellingPrice),
          new: Number(dto.sellingPrice),
        };
      }
      if (dto.mrp !== undefined && (dto.mrp === null ? null : Number(dto.mrp)) !== (existing.mrp === null ? null : Number(existing.mrp))) {
        changedFields.mrp = { old: existing.mrp === null ? null : Number(existing.mrp), new: dto.mrp === null ? null : Number(dto.mrp) };
      }
      if (dto.isSerialised !== undefined && dto.isSerialised !== existing.isSerialised) {
        changedFields.isSerialised = { old: existing.isSerialised, new: dto.isSerialised };
      }
      if (dto.expiryTracking !== undefined && dto.expiryTracking !== existing.expiryTracking) {
        changedFields.expiryTracking = { old: existing.expiryTracking, new: dto.expiryTracking };
      }
      if (dto.isActive !== undefined && dto.isActive !== existing.isActive) {
        changedFields.isActive = { old: existing.isActive, new: dto.isActive };
      }

      const updated = await tx.product.update({
        where: { id },
        data: {
          customFields: customFieldsInput(dto.customFields),
          productCode: dto.productCode,
          description: dto.description,
          uom: dto.uom,
          category: dto.category,
          hsnCode,
          materialGroup,
          drawingReference,
          brand,
          taxPreference: dto.taxPreference ?? undefined,
          gstRate: dto.gstRate !== undefined ? new Prisma.Decimal(dto.gstRate) : undefined,
          purchasePrice:
            dto.purchasePrice !== undefined ? new Prisma.Decimal(dto.purchasePrice) : undefined,
          sellingPrice:
            dto.sellingPrice !== undefined ? new Prisma.Decimal(dto.sellingPrice) : undefined,
          mrp: dto.mrp === undefined ? undefined : dto.mrp === null ? null : new Prisma.Decimal(dto.mrp),
          isSerialised: dto.isSerialised,
          expiryTracking: dto.expiryTracking,
          warrantyMonths: dto.warrantyMonths === undefined ? undefined : dto.warrantyMonths,
          isActive: dto.isActive,
          updatedById: user.id,
        },
      });

      // Specifications: replace wholesale. Cheap because the row count is
      // small and the UI always sends the full ordered list.
      if (dto.specifications !== undefined) {
        await tx.productSpecification.deleteMany({ where: { productId: id } });
        if (dto.specifications.length > 0) {
          await tx.productSpecification.createMany({
            data: dto.specifications.map((spec, index) => ({
              productId: id,
              label: spec.label,
              value: spec.value,
              sortOrder: index,
            })),
          });
        }
      }

      // Plant assignments: diff by shopId, then add new, update existing,
      // remove dropped. New assignments with openingStock > 0 emit an
      // OPENING ledger entry. Existing assignments never re-post opening
      // stock to avoid double-counting on form re-submits.
      if (dto.plants) {
        const existingByShop = new Map(existing.plants.map((plant) => [plant.shopId, plant]));
        const incomingByShop = new Map(dto.plants.map((plant) => [plant.shopId, plant]));

        const newAssignments: ProductPlantDto[] = [];

        for (const incoming of dto.plants) {
          const prior = existingByShop.get(incoming.shopId);
          if (prior) {
            await tx.productPlant.update({
              where: { id: prior.id },
              data: {
                storageLocationId: incoming.storageLocationId ?? null,
                ...this.plantBatchExpiryFields(incoming),
                minStockLevel: new Prisma.Decimal(incoming.minStockLevel ?? 0),
                maxStockLevel:
                  incoming.maxStockLevel === undefined
                    ? null
                    : new Prisma.Decimal(incoming.maxStockLevel),
                reorderQty:
                  incoming.reorderQty === undefined
                    ? null
                    : new Prisma.Decimal(incoming.reorderQty),
                isActive: incoming.isActive ?? prior.isActive,
                updatedById: user.id,
              },
            });
          } else {
            await tx.productPlant.create({
              data: {
                productId: id,
                shopId: incoming.shopId,
                storageLocationId: incoming.storageLocationId ?? null,
                openingStock: new Prisma.Decimal(incoming.openingStock ?? 0),
                ...this.plantBatchExpiryFields(incoming),
                minStockLevel: new Prisma.Decimal(incoming.minStockLevel ?? 0),
                maxStockLevel:
                  incoming.maxStockLevel === undefined
                    ? null
                    : new Prisma.Decimal(incoming.maxStockLevel),
                reorderQty:
                  incoming.reorderQty === undefined
                    ? null
                    : new Prisma.Decimal(incoming.reorderQty),
                isActive: incoming.isActive ?? true,
                createdById: user.id,
              },
            });
            newAssignments.push(incoming);
          }
        }

        for (const prior of existing.plants) {
          if (!incomingByShop.has(prior.shopId)) {
            // Two-tier removal: hard-delete the plant when there is no
            // transaction history against (productId, shopId), otherwise
            // soft-deactivate so historical rows still resolve their plant
            // context without a missing FK. The user-facing "Delete" action
            // therefore feels like a real delete when it's safe to do, and
            // gracefully degrades to "Deactivate" otherwise.
            const [grCount, giCount, poCount, dmgCount, ledgerCount, summaryRow] =
              await Promise.all([
                tx.goodsReceiptItem.count({
                  where: { productId: id, header: { shopId: prior.shopId } },
                }),
                tx.goodsIssueItem.count({
                  where: { productId: id, header: { shopId: prior.shopId } },
                }),
                tx.purchaseOrderItem.count({
                  where: { productId: id, header: { shopId: prior.shopId } },
                }),
                tx.damagedStock.count({
                  where: { productId: id, shopId: prior.shopId },
                }),
                tx.stockLedger.count({
                  where: { productId: id, shopId: prior.shopId },
                }),
                tx.stockSummary.findUnique({
                  where: { shopId_productId: { shopId: prior.shopId, productId: id } },
                  select: { currentStock: true },
                }),
              ]);
            const hasHistory =
              grCount + giCount + poCount + dmgCount + ledgerCount > 0 ||
              (summaryRow && Number(summaryRow.currentStock) !== 0);

            if (hasHistory) {
              await tx.productPlant.update({
                where: { id: prior.id },
                data: { isActive: false, updatedById: user.id },
              });
            } else {
              await tx.productPlant.delete({ where: { id: prior.id } });
            }
          }
        }

        for (const incoming of newAssignments) {
          if (Number(incoming.openingStock ?? 0) > 0) {
            await this.postOpeningStock(tx, user, {
              ref: `OPENING-${updated.productCode}-${incoming.shopId.slice(0, 8)}`,
              shopId: incoming.shopId,
              productId: id,
              qty: Number(incoming.openingStock),
              unitCost: updated.purchasePrice,
              remarks: this.openingStockRemarks(incoming),
            });
          }
        }
      }

      // Log audit if any fields changed
      if (Object.keys(changedFields).length > 0) {
        await this.audit.log(
          buildUpdateProductAudit({
            companyId: requireCompanyId(user),
            userId: user.id,
            productId: updated.id,
            productCode: updated.productCode,
            changedFields,
          }),
          tx,
        );
      }

      const refreshed = await tx.product.findUniqueOrThrow({
        where: { id },
        include: PRODUCT_INCLUDE,
      });
      return this.serializeProduct(refreshed);
    });
  }

  /**
   * The stock levels of a product in one shop. Every other shop stays as it is, where `plants` of an update replaces them all.
   */
  async setShopLevels(user: RequestUser, id: string, shopId: string, dto: ProductLevelsDto) {
    assertShopScope(user, shopId);
    const companyId = requireCompanyId(user);
    // Serializable: of two people who change the minimum and the maximum at once, the second is checked against the first.
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const plant = await tx.productPlant.findFirst({
        where: { productId: id, shopId, isActive: true, product: { companyId } },
        include: { ...PRODUCT_INCLUDE.plants.include, product: { select: { productCode: true } } },
      });
      if (!plant) throw new NotFoundException('This product is not kept in this shop');
      const { product, ...row } = plant;
      const before = this.decoratePlant(row);
      const levels = {
        minStockLevel: dto.minStockLevel ?? before.minStockLevel,
        maxStockLevel: dto.maxStockLevel === undefined ? before.maxStockLevel : dto.maxStockLevel,
        reorderQty: dto.reorderQty === undefined ? before.reorderQty : dto.reorderQty,
      };
      if (levels.maxStockLevel !== null && levels.maxStockLevel < levels.minStockLevel) {
        const message = 'Max stock level must be greater than or equal to min stock level';
        throw new BadRequestException({ message, details: [{ path: 'maxStockLevel', message }] });
      }

      const changedFields: ProductChangedFields = {
        ...(levels.minStockLevel !== before.minStockLevel ? { minStockLevel: { old: before.minStockLevel, new: levels.minStockLevel } } : {}),
        ...(levels.maxStockLevel !== before.maxStockLevel ? { maxStockLevel: { old: before.maxStockLevel, new: levels.maxStockLevel } } : {}),
        ...(levels.reorderQty !== before.reorderQty ? { reorderQty: { old: before.reorderQty, new: levels.reorderQty } } : {}),
      };
      if (Object.keys(changedFields).length === 0) return before;

      const saved = await tx.productPlant.update({
        where: { id: plant.id },
        data: {
          minStockLevel: new Prisma.Decimal(levels.minStockLevel),
          maxStockLevel: levels.maxStockLevel === null ? null : new Prisma.Decimal(levels.maxStockLevel),
          reorderQty: levels.reorderQty === null ? null : new Prisma.Decimal(levels.reorderQty),
          updatedById: user.id,
        },
        include: PRODUCT_INCLUDE.plants.include,
      });
      await this.audit.log(
        buildUpdateProductAudit({ companyId, userId: user.id, productId: id, productCode: product.productCode, changedFields, shopId }),
        tx,
      );
      return this.decoratePlant(saved);
    });
  }

  /** The GST-by-category rule tables and disclaimer, for display and the form's matcher. */
  gstCategoryRules() {
    return gstCategoryRulesPayload();
  }

  /**
   * Set every product's GST % from the category rules (GST 2.0 slabs).
   * Company-wide roles cover the whole company catalogue; shop-scoped roles
   * only the products assigned to their shops (as the product list shows them).
   * A dry run only reports what would change.
   */
  async applyGstCategoryRules(
    user: RequestUser,
    options: { dryRun?: boolean } = {},
  ): Promise<GstCategoryApplyResult> {
    const companyId = requireCompanyId(user);
    const dryRun = options.dryRun === true;
    const where: Prisma.ProductWhereInput = { companyId };
    if (isShopScopedRole(user.role)) {
      where.plants = { some: { shopId: { in: shopIdsForUser(user) ?? [] } } };
    }

    const products = await this.prisma.product.findMany({
      where,
      select: { id: true, productCode: true, description: true, category: true, hsnCode: true, gstRate: true },
      orderBy: [{ productCode: 'asc' }],
    });

    const changes: GstCategoryChange[] = [];
    for (const product of products) {
      const suggestion = suggestGstRate(product);
      const from = Number(product.gstRate ?? 0);
      if (from === suggestion.rate) continue;
      changes.push({
        id: product.id,
        productCode: product.productCode,
        description: product.description,
        category: product.category,
        from,
        to: suggestion.rate,
        label: suggestion.label,
      });
    }

    if (!dryRun && changes.length > 0) {
      // One update per target rate keeps this to at most four statements.
      const idsByRate = new Map<number, string[]>();
      for (const change of changes) {
        idsByRate.set(change.to, [...(idsByRate.get(change.to) ?? []), change.id]);
      }
      await this.prisma.$transaction(async (tx) => {
        for (const [rate, ids] of idsByRate) {
          await tx.product.updateMany({
            where: { companyId, id: { in: ids } },
            data: { gstRate: new Prisma.Decimal(rate), updatedById: user.id },
          });
        }
      }, BULK_TX_OPTIONS);

      for (const change of changes) {
        await this.audit.log(
          buildUpdateProductAudit({
            companyId,
            userId: user.id,
            productId: change.id,
            productCode: change.productCode,
            changedFields: { gstRate: { old: change.from, new: change.to } },
          }),
        );
      }
    }

    return {
      dryRun,
      total: products.length,
      changed: changes.length,
      unchanged: products.length - changes.length,
      changes,
    };
  }

  async deletionImpact(user: RequestUser, id: string) {
    const existing = await this.get(user, id);
    const shopIds = existing.plants.map((plant) => plant.shopId);
    const [relatedUsage, stockBalances, shops] = await Promise.all([
      this.prisma.$transaction([
        this.prisma.goodsReceiptItem.count({ where: { productId: id } }),
        this.prisma.goodsIssueItem.count({ where: { productId: id } }),
        this.prisma.purchaseOrderItem.count({ where: { productId: id } }),
        this.prisma.damagedStock.count({ where: { productId: id } }),
        this.prisma.stockLedger.count({ where: { productId: id } }),
      ]),
      this.buildStockBalanceMap(this.prisma, [id], shopIds),
      this.prisma.shop.findMany({
        where: { id: { in: shopIds } },
        select: { id: true, shopNumber: true, shopName: true },
      }),
    ]);

    const [goodsReceiptCount, goodsIssueCount, purchaseOrderCount, damagedCount, ledgerCount] =
      relatedUsage;
    const currentStock = Array.from(stockBalances.entries())
      .filter(([key]) => key.startsWith(`${id}:`))
      .reduce((sum, [, balance]) => sum + balance, 0);
    const historyCount =
      goodsReceiptCount + goodsIssueCount + purchaseOrderCount + damagedCount + ledgerCount;

    let reason = 'This product can be deleted.';
    if (currentStock > 0 && historyCount > 0) {
      reason =
        'Cannot delete this product because stock is still available and transaction history already exists. Deactivate it instead.';
    } else if (currentStock > 0) {
      reason =
        'Cannot delete this product because stock is still available in one or more plants. Move the stock to zero first or deactivate it instead.';
    } else if (historyCount > 0) {
      reason =
        'Cannot delete this product because transaction history already exists, even though visible stock is zero. Deactivate it instead.';
    }

    return {
      canDelete: currentStock === 0 && historyCount === 0,
      reason,
      suggestedAction: currentStock === 0 && historyCount === 0 ? null : 'deactivate',
      currentStock,
      historyCount,
      history: {
        goodsReceipts: goodsReceiptCount,
        goodsIssues: goodsIssueCount,
        purchaseOrders: purchaseOrderCount,
        damaged: damagedCount,
        stockLedger: ledgerCount,
      },
      plants: (() => {
        const shopById = new Map(shops.map((s) => [s.id, s]));
        return existing.plants.map((plant) => {
          const shop = shopById.get(plant.shopId);
          return {
            shopId: plant.shopId,
            shopNumber: shop?.shopNumber ?? plant.shopId,
            shopName: shop?.shopName ?? null,
            isActive: plant.isActive,
            currentStock: stockBalances.get(`${id}:${plant.shopId}`) ?? 0,
          };
        });
      })(),
    };
  }

  async remove(user: RequestUser, id: string) {
    const existing = await this.get(user, id);
    const impact = await this.deletionImpact(user, id);
    if (!impact.canDelete) {
      throw new BadRequestException({
        message: impact.reason,
        error: {
          message: impact.reason,
          code: 'PRODUCT_DELETE_BLOCKED',
          details: impact,
        },
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.product.delete({ where: { id } });
      await this.audit.log(
        buildDeleteProductAudit({
          companyId: assertCompanyId(user),
          userId: user.id,
          productId: existing.id,
          productCode: existing.productCode,
          description: existing.description,
        }),
        tx,
      );
    });

    return { ok: true };
  }

  /**
   * Bulk update plant-level inventory thresholds from a CSV upload. Keyed by
   * (productCode, shopNumber, optional storageLocationCode). Only writes
   * minStockLevel, maxStockLevel, reorderQty, and storageLocationId — never
   * posts stock-ledger movements, so opening balances stay intact.
   */
  async bulkUpdateInventory(user: RequestUser, dto: BulkInventoryDto) {
    const errors: Array<{ row: number; message: string }> = [];
    let updated = 0;

    // Resolve master lookups in batches so we do at most a constant number of
    // queries regardless of row count.
    const codes = [...new Set(dto.rows.map((row) => row.productCode.toUpperCase()))];
    const shopNumbers = [...new Set(dto.rows.map((row) => row.shopNumber))];
    const [products, shops] = await Promise.all([
      // Codes repeat across companies (#241): resolve them in the caller's company only.
      this.prisma.product.findMany({
        where: { companyId: requireCompanyId(user), productCode: { in: codes } },
        select: { id: true, productCode: true },
      }),
      this.prisma.shop.findMany({
        where: { shopNumber: { in: shopNumbers } },
        select: { id: true, shopNumber: true },
      }),
    ]);
    const productByCode = new Map(products.map((p) => [p.productCode, p.id]));
    const shopByNumber = new Map(shops.map((s) => [s.shopNumber, s.id]));

    await this.prisma.$transaction(async (tx) => {
      const shopIds = shops.map((s) => s.id);
      const locationCodes = [...new Set(dto.rows.map((row) => row.storageLocationCode).filter((code): code is string => Boolean(code)))];
      const locations = locationCodes.length
        ? await tx.storageLocation.findMany({ where: { shopId: { in: shopIds }, code: { in: locationCodes } }, select: { id: true, shopId: true, code: true } })
        : [];
      const plants = await tx.productPlant.findMany({
        where: { shopId: { in: shopIds }, productId: { in: products.map((p) => p.id) } },
        select: { id: true, productId: true, shopId: true, minStockLevel: true, maxStockLevel: true },
      });
      const locationIds = new Map(locations.map((l) => [`${l.shopId}:${l.code}`, l.id]));
      const plantByKey = new Map(plants.map((p) => [`${p.productId}:${p.shopId}`, p]));
      for (let i = 0; i < dto.rows.length; i += 1) {
        const row = dto.rows[i];
        const rowNumber = i + 2; // header is row 1 in the source CSV
        try {
          await this.applyBulkInventoryRow(tx, user, row, productByCode, shopByNumber, locationIds, plantByKey);
          updated += 1;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unknown error';
          errors.push({ row: rowNumber, message });
        }
      }
    }, BULK_TX_OPTIONS);

    return { updated, errors, total: dto.rows.length };
  }

  private async applyBulkInventoryRow(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    row: BulkInventoryRowDto,
    productByCode: Map<string, string>,
    shopByNumber: Map<string, string>,
    /** By `shopId:code`. */
    locationIds: Map<string, string>,
    /** By `productId:shopId`, kept up to date as rows are applied. */
    plantByKey: Map<string, { id: string; minStockLevel: Prisma.Decimal; maxStockLevel: Prisma.Decimal | null }>,
  ) {
    const productId = productByCode.get(row.productCode.toUpperCase());
    if (!productId) {
      throw new Error(`Product not found: ${row.productCode}`);
    }
    const shopId = shopByNumber.get(row.shopNumber);
    if (!shopId) {
      throw new Error(`Plant not found: ${row.shopNumber}`);
    }
    assertShopScope(user, shopId);

    let storageLocationId: string | undefined;
    if (row.storageLocationCode) {
      storageLocationId = locationIds.get(`${shopId}:${row.storageLocationCode}`);
      if (!storageLocationId) {
        throw new Error(`Storage location not found for plant ${row.shopNumber}: ${row.storageLocationCode}`);
      }
    }

    const plant = plantByKey.get(`${productId}:${shopId}`);
    if (!plant) {
      throw new Error(`Product ${row.productCode} is not assigned to plant ${row.shopNumber}`);
    }

    const nextMin = row.minStock !== undefined ? row.minStock : Number(plant.minStockLevel);
    const nextMax =
      row.maxStock !== undefined
        ? row.maxStock
        : plant.maxStockLevel == null
          ? null
          : Number(plant.maxStockLevel);
    if (nextMax !== null && nextMax < nextMin) {
      throw new Error('Max stock level must be greater than or equal to min stock level');
    }

    await tx.productPlant.update({
      where: { id: plant.id },
      data: {
        ...(row.minStock !== undefined ? { minStockLevel: new Prisma.Decimal(row.minStock) } : {}),
        ...(row.maxStock !== undefined ? { maxStockLevel: new Prisma.Decimal(row.maxStock) } : {}),
        ...(row.reorderQty !== undefined ? { reorderQty: new Prisma.Decimal(row.reorderQty) } : {}),
        ...(storageLocationId ? { storageLocationId } : {}),
        updatedById: user.id,
      },
    });
    // A later row for the same product and plant is checked against what this one set.
    if (row.minStock !== undefined) plant.minStockLevel = new Prisma.Decimal(row.minStock);
    if (row.maxStock !== undefined) plant.maxStockLevel = new Prisma.Decimal(row.maxStock);
  }

  /**
   * `atomic`: all or nothing. One row failing rolls the whole call back and the error lists every row that failed,
   * so a list of products added from a chat approval is never half added. Without it, rows that pass are kept and
   * rows that fail are reported (the import screens).
   * `newCustomFields`: values of the company's own fields, already checked, for every product this creates.
   */
  async bulkUpsert(user: RequestUser, dto: BulkProductUpsertDto, options: { atomic?: boolean; newCustomFields?: Record<string, unknown> } = {}) {
    const validateOnly = dto.validateOnly ?? false;
    // Blank cells are kept blank only on the Guest house template; everyone else must fill in every row as before.
    // The Guest house template sells without GST: its new products start at 0% instead of the suggested rate.
    const guestHouse = await companyIsGuestHouse(this.prisma, user.companyId);
    if (!guestHouse) {
      const problems = standardImportProblems(dto.rows);
      if (problems.length) throw new BadRequestException(problems);
    }
    const accessibleShops = await this.getAccessibleShops(user);
    const explicitCodes = [
      ...new Set(dto.rows.map((row) => row.productCode?.trim().toUpperCase()).filter(Boolean) as string[]),
    ];

    return this.prisma.$transaction(async (tx) => {
      if (!validateOnly && dto.rows.some((row) => !row.productCode?.trim())) await this.lockProductCodes(tx, requireCompanyId(user));
      const [existingProducts, locations] = await Promise.all([
        explicitCodes.length
          ? tx.product.findMany({
              where: { companyId: requireCompanyId(user), productCode: { in: explicitCodes } },
              include: PRODUCT_INCLUDE,
            })
          : Promise.resolve([] as ProductRow[]),
        accessibleShops.length
          ? tx.storageLocation.findMany({
              where: { shopId: { in: accessibleShops.map((shop) => shop.id) } },
              select: { id: true, shopId: true, code: true, name: true, isActive: true },
            })
          : Promise.resolve([] as Array<{ id: string; shopId: string; code: string; name: string; isActive: boolean }>),
      ]);

      const productByCode = new Map(existingProducts.map((product) => [product.productCode, product]));
      const reservedCodes = new Set(
        [...explicitCodes, ...existingProducts.map((product) => product.productCode)].map((value) =>
          value.trim().toUpperCase(),
        ),
      );
      const locationByKey = new Map(
        locations.map((location) => [
          `${location.shopId}:${location.code.trim().toUpperCase()}`,
          location,
        ]),
      );
      // Pre-filter to active only — applyBulkUpsertRow only ever needs active locations.
      const locationsByShop = new Map<
        string,
        Array<{ id: string; shopId: string; code: string; name: string; isActive: boolean }>
      >();
      for (const location of locations) {
        if (!location.isActive) continue;
        const bucket = locationsByShop.get(location.shopId) ?? [];
        bucket.push(location);
        locationsByShop.set(location.shopId, bucket);
      }

      const stockBalances = await this.buildStockBalanceMap(
        tx,
        existingProducts.map((product) => product.id),
        accessibleShops.map((shop) => shop.id),
      );

      let created = 0;
      let updated = 0;
      let validated = 0;
      let failed = 0;
      const results: BulkUpsertRowResult[] = [];
      const knownPrefixes = new Map<string, string>();

      for (let index = 0; index < dto.rows.length; index += 1) {
        const row = dto.rows[index];
        const rowNumber = index + 2;
        try {
          const result = await this.applyBulkUpsertRow(
            tx,
            user,
            row,
            rowNumber,
            validateOnly,
            productByCode,
            reservedCodes,
            knownPrefixes,
            accessibleShops,
            locationByKey,
            locationsByShop,
            stockBalances,
            guestHouse,
            options.newCustomFields,
          );
          results.push(result);
          if (result.status === 'created') created += 1;
          else if (result.status === 'updated') updated += 1;
          else if (result.status === 'validated') validated += 1;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unknown error';
          failed += 1;
          results.push({
            row: rowNumber,
            status: 'failed',
            action: row.productCode ? 'update' : 'create',
            productCode: row.productCode?.trim().toUpperCase() || '(new product)',
            shopNumber: row.shopNumber?.trim() || user.shopId || '(unknown plant)',
            message,
            warnings: [],
          });
        }
      }

      if (options.atomic && failed > 0) {
        const errors = results.filter((result) => result.status === 'failed').map((result) => ({ row: result.row, message: result.message }));
        throw new BadRequestException({
          code: 'BULK_PRODUCTS_FAILED',
          message: `No products were added. ${errors.slice(0, 3).map((e) => `Row ${e.row - 1}: ${e.message}`).join('; ')}${errors.length > 3 ? ` (and ${errors.length - 3} more)` : ''}`,
          errors,
        });
      }

      return {
        validateOnly,
        total: dto.rows.length,
        created,
        updated,
        validated,
        failed,
        results,
        errors: results
          .filter((result) => result.status === 'failed')
          .map((result) => ({ row: result.row, message: result.message })),
      };
    }, BULK_TX_OPTIONS);
  }

  private async applyBulkUpsertRow(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    row: BulkProductUpsertRowDto,
    rowNumber: number,
    validateOnly: boolean,
    productByCode: Map<string, ProductRow>,
    reservedCodes: Set<string>,
    knownPrefixes: Map<string, string>,
    shops: Array<{ id: string; shopNumber: string; shopName: string }>,
    locationByKey: Map<string, { id: string; shopId: string; code: string; name: string; isActive: boolean }>,
    locationsByShop: Map<
      string,
      Array<{ id: string; shopId: string; code: string; name: string; isActive: boolean }>
    >,
    stockBalances: Map<string, number>,
    /** The Guest house template: a new product starts at 0% GST. */
    guestHouse = false,
    newCustomFields?: Record<string, unknown>,
  ): Promise<BulkUpsertRowResult> {
    const shop = this.resolveShopForImportRow(user, row, shops);
    const warnings: string[] = [];
    if (row.sellingPrice !== undefined && row.purchasePrice !== undefined && row.sellingPrice < row.purchasePrice) {
      warnings.push('Selling price is lower than purchase price.');
    }

    const incomingCode = row.productCode?.trim().toUpperCase();
    const companyId = requireCompanyId(user);
    const productCode =
      incomingCode ??
      (await this.resolveGeneratedProductCode(tx, companyId, shop.id, row.category, reservedCodes, knownPrefixes));
    const existing = incomingCode ? productByCode.get(incomingCode) : undefined;
    // Codes are unique per company (#241), so `existing` is the caller's company's
    // product. Only one already stocked in a shop the caller can access is updated.
    if (existing && !existing.plants.some((plant) => shops.some((s) => s.id === plant.shopId))) {
      throw new Error(`Product code ${incomingCode} is not available`);
    }
    const action: 'create' | 'update' = existing ? 'update' : 'create';
    let createdProductId: string | undefined;
    // locationsByShop is pre-filtered to active; no secondary filter needed.
    const rowLocations = locationsByShop.get(shop.id) ?? [];
    // O(1) location lookup by id — used when building the in-memory plant shape below.
    const locationById = new Map(rowLocations.map((l) => [l.id, l]));

    let storageLocationId: string | null = null;
    if (row.storageLocationCode) {
      const location = locationByKey.get(`${shop.id}:${row.storageLocationCode.trim().toUpperCase()}`);
      if (!location || !location.isActive) {
        throw new Error(
          `Storage location not found for plant ${shop.shopNumber}: ${row.storageLocationCode}`,
        );
      }
      storageLocationId = location.id;
    } else if (!existing) {
      if (rowLocations.length === 1) {
        storageLocationId = rowLocations[0].id;
      } else if (rowLocations.length > 1) {
        throw new Error(
          `Storage location code is required for plant ${shop.shopNumber} because it has multiple active locations`,
        );
      }
    }

    const plantPayload: ProductPlantDto = {
      shopId: shop.id,
      storageLocationId: storageLocationId ?? undefined,
      openingStock: Number(row.openingStock ?? 0),
      batchNumber: row.batchNumber,
      expiryDate: row.expiryDate,
      minStockLevel: Number(row.minStockLevel ?? 0),
      maxStockLevel: row.maxStockLevel,
      reorderQty: row.reorderQty,
      isActive: row.isActive ?? true,
    };
    await this.validateAssignments(user, [plantPayload], tx);

    if (action === 'create') {
      const companyId = requireCompanyId(user);
      // tx: rows created earlier in this import count against the limit too.
      await this.subscriptions.assertSkuLimit(companyId, tx);
      warnings.push(
        incomingCode ? 'SKU was not found and will be created as a new product.' : 'SKU will be auto-generated from the category.',
      );

      if (!validateOnly) {
        const created = await tx.product.create({
          data: {
            companyId,
            productCode,
            description: row.description,
            uom: row.uom,
            category: row.category,
            hsnCode: row.hsnCode ?? null,
            materialGroup: row.materialGroup ?? null,
            drawingReference: row.drawingReference ?? null,
            brand: row.brand ?? null,
            customFields: customFieldsInput(newCustomFields),
            taxPreference: row.taxPreference ?? TaxPreference.TAXABLE,
            gstRate: new Prisma.Decimal(guestHouse ? 0 : suggestGstRate(row).rate),
            purchasePrice: new Prisma.Decimal(row.purchasePrice ?? 0),
            sellingPrice: new Prisma.Decimal(row.sellingPrice ?? 0),
            isActive: row.isActive ?? true,
            createdById: user.id,
            plants: {
              create: {
                shopId: shop.id,
                storageLocationId,
                openingStock: new Prisma.Decimal(row.openingStock ?? 0),
                ...this.plantBatchExpiryFields(row),
                minStockLevel: new Prisma.Decimal(row.minStockLevel ?? 0),
                maxStockLevel:
                  row.maxStockLevel === undefined ? null : new Prisma.Decimal(row.maxStockLevel),
                reorderQty:
                  row.reorderQty === undefined ? null : new Prisma.Decimal(row.reorderQty),
                isActive: row.isActive ?? true,
                createdById: user.id,
              },
            },
          },
          include: PRODUCT_INCLUDE,
        });

        if (Number(row.openingStock ?? 0) > 0) {
          await this.postOpeningStock(tx, user, {
            ref: `BULK-IMPORT-${productCode}-${shop.id.slice(0, 8)}`,
            shopId: shop.id,
            productId: created.id,
            qty: Number(row.openingStock ?? 0),
            unitCost: created.purchasePrice,
            remarks: this.openingStockRemarks(row),
          });
        }

        productByCode.set(productCode, created);
        createdProductId = created.id;
        stockBalances.set(`${created.id}:${shop.id}`, Number(row.openingStock ?? 0));
      } else {
        const planned = {
          id: `planned:${productCode}`,
          productCode,
          description: row.description,
          uom: row.uom,
          category: row.category,
          hsnCode: row.hsnCode ?? null,
          materialGroup: row.materialGroup ?? null,
          drawingReference: row.drawingReference ?? null,
          brand: row.brand ?? null,
          taxPreference: row.taxPreference ?? TaxPreference.TAXABLE,
          purchasePrice: new Prisma.Decimal(row.purchasePrice ?? 0),
          sellingPrice: new Prisma.Decimal(row.sellingPrice ?? 0),
          isActive: row.isActive ?? true,
          createdAt: new Date(),
          updatedAt: new Date(),
          createdById: user.id,
          updatedById: null,
          plants: [
            {
              id: `planned-plant:${productCode}:${shop.id}`,
              productId: `planned:${productCode}`,
              shopId: shop.id,
              storageLocationId,
              openingStock: new Prisma.Decimal(row.openingStock ?? 0),
              minStockLevel: new Prisma.Decimal(row.minStockLevel ?? 0),
              maxStockLevel:
                row.maxStockLevel === undefined ? null : new Prisma.Decimal(row.maxStockLevel),
              reorderQty:
                row.reorderQty === undefined ? null : new Prisma.Decimal(row.reorderQty),
              isActive: row.isActive ?? true,
              createdAt: new Date(),
              updatedAt: new Date(),
              createdById: user.id,
              updatedById: null,
              storageLocation: storageLocationId
                ? (() => {
                    const loc = locationById.get(storageLocationId);
                    return { id: storageLocationId, code: loc?.code ?? '', name: loc?.name ?? '' };
                  })()
                : null,
            },
          ],
          specifications: [],
        } as unknown as ProductRow;
        productByCode.set(productCode, planned);
        stockBalances.set(`${planned.id}:${shop.id}`, Number(row.openingStock ?? 0));
      }

      return {
        row: rowNumber,
        status: validateOnly ? 'validated' : 'created',
        action,
        productCode,
        shopNumber: shop.shopNumber,
        message: validateOnly
          ? `Ready to create ${productCode} in plant ${shop.shopNumber}`
          : `Created ${productCode} in plant ${shop.shopNumber}`,
        warnings,
        ...(createdProductId ? { productId: createdProductId } : {}),
      };
    }

    if (!existing) {
      throw new Error('Product not found for update');
    }
    const existingProduct = existing;
    const existingPlant = existingProduct.plants.find((plant) => plant.shopId === shop.id);
    const resolvedStorageLocationId =
      storageLocationId ?? existingPlant?.storageLocationId ?? (rowLocations.length === 1 ? rowLocations[0].id : null);
    if (!resolvedStorageLocationId && !existingPlant && rowLocations.length > 1) {
      throw new Error(
        `Storage location code is required for plant ${shop.shopNumber} because it has multiple active locations`,
      );
    }

    const currentStock = stockBalances.get(`${existingProduct.id}:${shop.id}`) ?? 0;
    // A cell left blank on an update keeps what the product already has (it never wipes a name, price or stock).
    const kept = {
      description: row.description || existingProduct.description,
      category: row.category || existingProduct.category,
      purchasePrice: row.purchasePrice ?? Number(existingProduct.purchasePrice),
      sellingPrice: row.sellingPrice ?? Number(existingProduct.sellingPrice),
      targetStock: row.openingStock ?? currentStock,
      plantOpeningStock: row.openingStock ?? Number(existingPlant?.openingStock ?? currentStock),
      minStockLevel: row.minStockLevel ?? Number(existingPlant?.minStockLevel ?? 0),
    };
    if (kept.targetStock !== currentStock) {
      warnings.push(
        `Current stock will be synchronized from ${currentStock} to ${kept.targetStock}.`,
      );
    }

    if (!validateOnly) {
      await tx.product.update({
        where: { id: existingProduct.id },
        data: {
          description: kept.description,
          uom: row.uom,
          category: kept.category,
          hsnCode: row.hsnCode ?? null,
          materialGroup: row.materialGroup ?? null,
          drawingReference: row.drawingReference ?? null,
          brand: row.brand ?? null,
          taxPreference: row.taxPreference ?? TaxPreference.TAXABLE,
          purchasePrice: new Prisma.Decimal(kept.purchasePrice),
          sellingPrice: new Prisma.Decimal(kept.sellingPrice),
          isActive: row.isActive ?? true,
          updatedById: user.id,
        },
      });

      if (existingPlant) {
        await tx.productPlant.update({
          where: { id: existingPlant.id },
          data: {
            storageLocationId: resolvedStorageLocationId,
            openingStock: new Prisma.Decimal(kept.plantOpeningStock),
            ...this.plantBatchExpiryFields(row),
            minStockLevel: new Prisma.Decimal(kept.minStockLevel),
            maxStockLevel:
              row.maxStockLevel === undefined ? null : new Prisma.Decimal(row.maxStockLevel),
            reorderQty: row.reorderQty === undefined ? null : new Prisma.Decimal(row.reorderQty),
            isActive: row.isActive ?? existingPlant.isActive,
            updatedById: user.id,
          },
        });
      } else {
        await tx.productPlant.create({
          data: {
            productId: existingProduct.id,
            shopId: shop.id,
            storageLocationId: resolvedStorageLocationId,
            openingStock: new Prisma.Decimal(kept.plantOpeningStock),
            ...this.plantBatchExpiryFields(row),
            minStockLevel: new Prisma.Decimal(kept.minStockLevel),
            maxStockLevel:
              row.maxStockLevel === undefined ? null : new Prisma.Decimal(row.maxStockLevel),
            reorderQty: row.reorderQty === undefined ? null : new Prisma.Decimal(row.reorderQty),
            isActive: row.isActive ?? true,
            createdById: user.id,
          },
        });
      }

      await this.syncImportedStockLevel(tx, user, {
        productId: existingProduct.id,
        productCode,
        shopId: shop.id,
        currentStock,
        targetStock: kept.targetStock,
        unitCost: new Prisma.Decimal(kept.purchasePrice),
      });
    }

    const balanceKey = `${existingProduct.id}:${shop.id}`;
    stockBalances.set(balanceKey, kept.targetStock);
    if (existingPlant) {
      existingPlant.storageLocationId = resolvedStorageLocationId;
      existingPlant.openingStock = new Prisma.Decimal(kept.plantOpeningStock);
      existingPlant.minStockLevel = new Prisma.Decimal(kept.minStockLevel);
      existingPlant.maxStockLevel =
        row.maxStockLevel === undefined ? null : new Prisma.Decimal(row.maxStockLevel);
      existingPlant.reorderQty =
        row.reorderQty === undefined ? null : new Prisma.Decimal(row.reorderQty);
      existingPlant.isActive = row.isActive ?? existingPlant.isActive;
    } else {
      existingProduct.plants.push({
        id: `planned-plant:${productCode}:${shop.id}`,
        productId: existingProduct.id,
        shopId: shop.id,
        storageLocationId: resolvedStorageLocationId,
        openingStock: new Prisma.Decimal(kept.plantOpeningStock),
        minStockLevel: new Prisma.Decimal(kept.minStockLevel),
        maxStockLevel:
          row.maxStockLevel === undefined ? null : new Prisma.Decimal(row.maxStockLevel),
        reorderQty: row.reorderQty === undefined ? null : new Prisma.Decimal(row.reorderQty),
        isActive: row.isActive ?? true,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdById: user.id,
        updatedById: null,
        storageLocation: resolvedStorageLocationId
          ? (() => {
              const loc = locationById.get(resolvedStorageLocationId);
              return { id: resolvedStorageLocationId, code: loc?.code ?? '', name: loc?.name ?? '' };
            })()
          : null,
      } as ProductRow['plants'][number]);
    }

    return {
      row: rowNumber,
      status: validateOnly ? 'validated' : 'updated',
      action,
      productCode,
      shopNumber: shop.shopNumber,
      message: validateOnly
        ? `Ready to update ${productCode} in plant ${shop.shopNumber}`
        : `Updated ${productCode} in plant ${shop.shopNumber}`,
      warnings,
    };
  }

  private async syncImportedStockLevel(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    args: {
      productId: string;
      productCode: string;
      shopId: string;
      currentStock: number;
      targetStock: number;
      /** Cost of stock added (the row's purchase price); removed stock leaves at its book cost. */
      unitCost: Prisma.Decimal;
    },
  ) {
    const delta = Number(args.targetStock) - Number(args.currentStock);
    if (delta === 0) {
      return;
    }

    const movement = {
      ref: `BULK-SYNC-${args.productCode}-${args.shopId.slice(0, 8)}-${Date.now()}`,
      // Today in the shop's own calendar, the date the day's other movements carry.
      date: await shopToday(tx, args.shopId),
      shopId: args.shopId,
      productId: args.productId,
      qty: Math.abs(delta),
      remarks: 'Bulk import stock sync',
      // Each sync is a new movement, never a replay of an earlier one.
      idempotencyKey: `bulk-sync:${args.productId}:${args.shopId}:${randomUUID()}`,
      userId: user.id,
    };
    const result =
      delta > 0
        ? await this.valuation.postInflow(tx, { ...movement, type: TransactionType.OPENING, unitCost: args.unitCost })
        : await this.valuation.postOutflow(tx, { ...movement, type: TransactionType.GOODS_ISSUE });
    // Tell the books the stock changed outside a receipt or issue: the movement's value, up or down.
    const value = result.movement.value ?? new Prisma.Decimal(0);
    await this.ledger.onStockAdjusted(tx, {
      kind: 'BULK_SYNC',
      shopId: args.shopId,
      userId: user.id,
      movementId: result.movement.id,
      reference: movement.ref,
      productCode: args.productCode,
      value: delta > 0 ? value : value.neg(),
      byCategory: await stockValuesByCategory(tx, [{ productId: args.productId, value }]),
    });
  }

  /** Stock on hand of each product in one warehouse. */
  async stockOnHand(shopId: string, productIds: string[]): Promise<Map<string, number>> {
    const balances = await this.stock.resolveBalances(this.prisma, shopId, productIds);
    return new Map(productIds.map((id) => [id, Number(balances.get(id) ?? 0)]));
  }

  /**
   * Replaces the stock on hand of products already stocked in a warehouse (opening stock from a list). The difference
   * is posted through the same valuation and books as a bulk import, all or nothing. Setting the same figures again
   * changes nothing. Serialised and batch-required products are refused: their units must be named.
   */
  async setStockOnHand(user: RequestUser, shopId: string, lines: Array<{ productId: string; quantity: number }>, remarks: string): Promise<{ changed: number; unchanged: number }> {
    assertShopScope(user, shopId);
    const companyId = requireCompanyId(user);
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      let changed = 0;
      const productIds = [...new Set(lines.map((line) => line.productId))];
      const plants = new Map(
        (await tx.productPlant.findMany({
          where: { shopId, productId: { in: productIds }, isActive: true, product: { companyId, isActive: true } },
          select: { id: true, productId: true, product: { select: { productCode: true, purchasePrice: true, isSerialised: true, expiryTracking: true } } },
        })).map((plant) => [plant.productId, plant]),
      );
      const onHand = new Map([...(await this.stock.resolveBalances(tx, shopId, productIds))].map(([id, qty]) => [id, Number(qty)]));
      const today = await shopToday(tx, shopId);
      for (const line of lines) {
        const plant = plants.get(line.productId);
        if (!plant) throw new BadRequestException('A product on the list is not stocked in this warehouse');
        const { productCode, purchasePrice, isSerialised, expiryTracking } = plant.product;
        if (isSerialised || expiryTracking === ExpiryTracking.MANDATORY) throw new BadRequestException(`${productCode} needs its serial numbers or batch: add its stock on the product page`);
        const current = onHand.get(line.productId) ?? 0;
        // A product listed twice: its second line starts from what the first one set.
        onHand.set(line.productId, line.quantity);
        await tx.productPlant.update({ where: { id: plant.id }, data: { openingStock: new Prisma.Decimal(line.quantity), updatedById: user.id } });
        const delta = line.quantity - current;
        if (delta === 0) continue;
        changed += 1;
        const movement = {
          ref: `OPENING-${productCode}`,
          date: today,
          shopId,
          productId: line.productId,
          qty: Math.abs(delta),
          remarks,
          idempotencyKey: `opening-set:${line.productId}:${shopId}:${randomUUID()}`,
          userId: user.id,
        };
        const result =
          delta > 0
            ? await this.valuation.postInflow(tx, { ...movement, type: TransactionType.OPENING, unitCost: purchasePrice })
            : await this.valuation.postOutflow(tx, { ...movement, type: TransactionType.ADJUSTMENT });
        const value = result.movement.value ?? new Prisma.Decimal(0);
        await this.ledger.onStockAdjusted(tx, { kind: 'BULK_SYNC', shopId, userId: user.id, movementId: result.movement.id, reference: movement.ref, productCode, value: delta > 0 ? value : value.neg(), byCategory: await stockValuesByCategory(tx, [{ productId: line.productId, value }]) });
        await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'PRODUCT', entityId: line.productId, oldValues: { stock: current }, newValues: { stock: line.quantity, reason: remarks } }, tx);
      }
      return { changed, unchanged: lines.length - changed };
    });
  }

  /**
   * Opening stock enters at the product's purchase price and updates the
   * shop's average cost (and FIFO layers), so later receipts average against
   * a real cost instead of zero.
   */
  private async postOpeningStock(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    args: { ref: string; shopId: string; productId: string; qty: number; unitCost: Prisma.Decimal; remarks: string },
  ) {
    const inflow = await this.valuation.postInflow(tx, {
      type: TransactionType.OPENING,
      ref: args.ref,
      date: await shopToday(tx, args.shopId),
      shopId: args.shopId,
      productId: args.productId,
      qty: args.qty,
      unitCost: args.unitCost,
      remarks: args.remarks,
      // Each opening entry is a new movement, never a replay of an earlier one.
      idempotencyKey: `opening:${args.productId}:${args.shopId}:${randomUUID()}`,
      userId: user.id,
    });
    // Tell the books stock was added outside a receipt. Before they are active it is part of the opening position
    // instead (see the opening-balance tool).
    const value = inflow.movement.value ?? new Prisma.Decimal(0);
    await this.ledger.onStockAdjusted(tx, {
      kind: 'OPENING_STOCK',
      shopId: args.shopId,
      userId: user.id,
      movementId: inflow.movement.id,
      reference: args.ref,
      remarks: args.remarks,
      value,
      byCategory: await stockValuesByCategory(tx, [{ productId: args.productId, value }]),
    });
  }

  async stockHistory(user: RequestUser, productId: string, query: { cursor?: string; take?: number }) {
    await this.get(user, productId);
    const take = clampTake(query.take);
    const rows = await this.prisma.stockLedger.findMany({
      where: {
        productId,
        ...(user.shopId ? { shopId: user.shopId } : {}),
      },
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      // Chronological, so each row's balance_qty follows the one before it.
      orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items, meta };
  }
}

/** The cells every imported row must fill in when the company is not on the Guest house template. */
export function standardImportProblems(rows: ReadonlyArray<{ description?: string; category?: string; purchasePrice?: number; sellingPrice?: number; openingStock?: number; minStockLevel?: number }>): string[] {
  const problems: string[] = [];
  rows.forEach((row, index) => {
    const at = `Row ${index + 1}`;
    if ((row.description ?? '').trim().length < 2) problems.push(`${at}: Description is required (at least 2 characters)`);
    if (!(row.category ?? '').trim()) problems.push(`${at}: Category is required`);
    if (row.purchasePrice === undefined) problems.push(`${at}: Purchase Price is required`);
    if (row.sellingPrice === undefined) problems.push(`${at}: Selling Price is required`);
    if (row.openingStock === undefined) problems.push(`${at}: Opening Stock is required`);
    if (row.minStockLevel === undefined) problems.push(`${at}: Min Stock Level is required`);
  });
  return problems;
}
