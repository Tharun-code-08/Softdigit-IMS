import { Injectable } from '@nestjs/common';
import { ImportDomain, Prisma, SubscriptionPlan } from '@prisma/client';
import { BUSINESS_TEMPLATES } from '../../common/config/config-transfer';
import { countActiveSkus, limitsFor, loadLimitOverride } from '../../common/plans/plan-override';
import { PrismaService } from '../../prisma/prisma.service';
import type { ColumnMapping } from './column-mapping';
import { cleanText, todayIn } from './normalizers';
import type { StagedRow, ValidationContext } from './import-validation';

type Db = Prisma.TransactionClient | PrismaService;

/** Units every tenant may use, whatever its template. */
export const BASE_UNITS = ['PCS', 'NOS', 'BOX', 'PKT', 'SET', 'PAIR', 'DOZ', 'KG', 'GM', 'MG', 'TON', 'LTR', 'ML', 'MTR', 'CM', 'MM', 'SQM', 'SQFT', 'ROLL', 'BAG', 'CTN', 'BOTTLE', 'STRIP', 'TAB', 'VIAL', 'TUBE', 'UNIT', 'HRS'];

/** GST slabs in percent, current and legacy (for opening data from earlier years). */
export const GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

export type ImportJobOptions = {
  defaultShopId?: string | null;
  effectiveDate?: string | null;
  /** Shops the initiating user may import into. */
  allowedShopIds?: string[];
  skipInvalidRows?: boolean;
  statusBeforeRollback?: string;
  reconciliation?: Record<string, unknown>;
  quotaCounted?: boolean;
};

export type BusinessProfile = {
  taxRegime?: 'GST' | 'VAT' | 'NONE';
  financialYearStartMonth?: number;
  currency?: string;
  timeZone?: string;
};

/** Distinct, non-empty, upper-cased values of one mapped column. */
function columnValues(rows: StagedRow[], mapping: ColumnMapping, field: string, upper = true): string[] {
  const index = mapping[field];
  if (index === null || index === undefined) return [];
  const set = new Set<string>();
  for (const row of rows) {
    const value = cleanText(row.cells[index]);
    if (value) set.add(upper ? value.toUpperCase() : value);
  }
  return [...set];
}

/**
 * Loads what the validation rules need for one import, only for the codes the
 * file mentions. Used by validation and again inside the commit transaction,
 * so data that changed since validation is caught before anything is written.
 */
@Injectable()
export class ImportContextService {
  constructor(private readonly prisma: PrismaService) {}

  async build(
    db: Db,
    job: { companyId: string; domain: ImportDomain; mapping: ColumnMapping; headers: string[]; options: ImportJobOptions },
    rows: StagedRow[],
  ): Promise<ValidationContext> {
    const { companyId, domain, mapping } = job;
    const [company, regional, onboarding, installation] = await Promise.all([
      db.company.findUnique({ where: { id: companyId }, select: { subscriptionPlan: true } }),
      db.tenantRegionalSettings.findUnique({ where: { companyId } }),
      db.tenantOnboarding.findUnique({ where: { companyId }, select: { businessProfile: true } }),
      db.tenantTemplateInstallation.findFirst({ where: { companyId, status: 'PUBLISHED' }, orderBy: { publishedAt: 'desc' }, select: { templateKey: true } }),
    ]);
    const profile = (onboarding?.businessProfile ?? {}) as BusinessProfile;
    const template = installation ? BUSINESS_TEMPLATES.find((t) => t.key === installation.templateKey) : undefined;
    const accountingCurrency = regional?.accountingCurrency ?? profile.currency ?? 'INR';
    const timeZone = regional?.timeZone ?? profile.timeZone ?? 'Asia/Kolkata';
    const taxRegime = profile.taxRegime ?? template?.catalog?.tax.regime ?? (accountingCurrency === 'INR' ? 'GST' : 'NONE');

    const allowedShopIds = job.options.allowedShopIds ?? [];
    const shops = await db.shop.findMany({
      where: { companyId, ...(allowedShopIds.length ? { id: { in: allowedShopIds } } : {}) },
      select: { id: true, shopNumber: true, shopName: true, isActive: true, costingMethod: true },
      orderBy: { shopNumber: 'asc' },
    });
    const shopIds = shops.map((s) => s.id);

    const ctx: ValidationContext = {
      mapping,
      headers: job.headers,
      today: todayIn(timeZone),
      accountingCurrency,
      taxRegime,
      allowedTaxRates: taxRegime === 'GST' ? [...new Set([...GST_RATES, ...(template?.catalog?.tax.rates ?? [])])].sort((a, b) => a - b) : null,
      allowedUnits: new Set([...BASE_UNITS, ...(template?.catalog?.units ?? [])]),
      knownCategories: new Set((template?.catalog?.categories ?? []).map((c) => c.toLowerCase())),
      defaultShopId: job.options.defaultShopId && shopIds.includes(job.options.defaultShopId) ? job.options.defaultShopId : shops.length === 1 ? shops[0].id : null,
      defaultDate: job.options.effectiveDate ?? null,
      shops: shops.map((s) => ({ ...s, costingMethod: s.costingMethod })),
      storageLocations: new Map(),
      products: new Map(),
      barcodes: new Set(),
      supplierCodes: new Map(),
      supplierNames: new Map(),
      customers: new Map(),
      stockedProductShops: new Set(),
      openingBalanceKeys: new Set(),
      firstTransactionDate: null,
      skuLimit: { max: null, current: 0 },
    };

    if (domain === 'PRODUCTS') {
      const [units, categories] = await Promise.all([
        db.$queryRaw<{ uom: string }[]>`SELECT DISTINCT upper(uom) AS uom FROM products WHERE company_id = ${companyId}::uuid`,
        db.$queryRaw<{ category: string }[]>`SELECT DISTINCT lower(category) AS category FROM products WHERE company_id = ${companyId}::uuid`,
      ]);
      units.forEach((u) => ctx.allowedUnits.add(u.uom));
      categories.forEach((c) => ctx.knownCategories.add(c.category));
      const plan = company?.subscriptionPlan ?? SubscriptionPlan.TRIAL;
      ctx.skuLimit = {
        max: limitsFor(plan, await loadLimitOverride(db, companyId)).maxSkus,
        current: shopIds.length ? await countActiveSkus(db, companyId) : 0,
      };
    }

    const skus = domain === 'PRODUCTS' || domain === 'OPENING_STOCK' ? columnValues(rows, mapping, 'sku') : [];
    for (const chunk of chunks(skus, 5_000)) {
      const found = await db.$queryRaw<{ id: string; code: string; is_active: boolean }[]>`
        SELECT id, upper(product_code) AS code, is_active FROM products
        WHERE company_id = ${companyId}::uuid AND upper(product_code) = ANY(${chunk})`;
      found.forEach((p) => ctx.products.set(p.code, { id: p.id, isActive: p.is_active }));
    }

    if (domain === 'PRODUCTS') {
      for (const chunk of chunks(columnValues(rows, mapping, 'barcode', false), 5_000)) {
        const found = await db.productBarcode.findMany({ where: { companyId, barcode: { in: chunk } }, select: { barcode: true } });
        found.forEach((b) => ctx.barcodes.add(b.barcode));
      }
    }

    if (domain === 'PRODUCTS' || domain === 'SUPPLIERS' || domain === 'OPENING_BALANCES') {
      const suppliers = await db.supplier.findMany({ where: { companyId }, select: { id: true, supplierCode: true, supplierName: true, deletedAt: true } });
      for (const s of suppliers) {
        ctx.supplierCodes.set(s.supplierCode.toUpperCase(), { id: s.id, name: s.supplierName, archived: s.deletedAt !== null });
        if (s.deletedAt === null) {
          const key = s.supplierName.toLowerCase();
          ctx.supplierNames.set(key, [...(ctx.supplierNames.get(key) ?? []), s.id]);
        }
      }
    }

    if ((domain === 'CUSTOMERS' || domain === 'OPENING_BALANCES') && shopIds.length) {
      const codes = columnValues(rows, mapping, domain === 'CUSTOMERS' ? 'code' : 'account');
      for (const chunk of chunks(codes, 5_000)) {
        const found = await db.$queryRaw<{ id: string; shop_id: string; code: string; customer_name: string }[]>`
          SELECT id, shop_id, upper(customer_code) AS code, customer_name FROM customers
          WHERE shop_id = ANY(${shopIds}::uuid[]) AND upper(customer_code) = ANY(${chunk})`;
        found.forEach((c) => ctx.customers.set(`${c.shop_id}:${c.code}`, { id: c.id, name: c.customer_name }));
      }
    }

    if (domain === 'OPENING_STOCK') {
      const locations = shopIds.length ? await db.storageLocation.findMany({ where: { shopId: { in: shopIds }, isActive: true }, select: { id: true, shopId: true, code: true } }) : [];
      for (const loc of locations) {
        const map = ctx.storageLocations.get(loc.shopId) ?? new Map<string, string>();
        map.set(loc.code.toUpperCase(), loc.id);
        ctx.storageLocations.set(loc.shopId, map);
      }
      const productIds = [...ctx.products.values()].map((p) => p.id);
      for (const chunk of chunks(productIds, 5_000)) {
        const moved = await db.stockLedger.groupBy({ by: ['productId', 'shopId'], where: { productId: { in: chunk }, shopId: { in: shopIds } } });
        moved.forEach((m) => ctx.stockedProductShops.add(`${m.productId}:${m.shopId}`));
      }
    }

    if (domain === 'OPENING_BALANCES') {
      const lines = await db.openingBalanceLine.findMany({
        where: { companyId, accountType: { not: 'OPENING_BALANCE_EQUITY' }, journal: { reversalOfId: null, reversedBy: { is: null } } },
        select: { accountType: true, accountName: true, customerId: true, supplierId: true, journal: { select: { shopId: true } } },
      });
      for (const line of lines) {
        ctx.openingBalanceKeys.add(`${line.accountType}:${line.customerId ?? line.supplierId ?? line.accountName.toUpperCase()}:${line.journal.shopId}`);
      }
      if (shopIds.length) {
        const [firstInvoice, firstBill] = await Promise.all([
          db.invoiceHeader.findFirst({ where: { shopId: { in: shopIds } }, orderBy: { invoiceDate: 'asc' }, select: { invoiceDate: true } }),
          db.supplierBillHeader.findFirst({ where: { shopId: { in: shopIds } }, orderBy: { billDate: 'asc' }, select: { billDate: true } }),
        ]);
        const dates = [firstInvoice?.invoiceDate, firstBill?.billDate].filter((d): d is Date => !!d).map((d) => d.toISOString().slice(0, 10));
        ctx.firstTransactionDate = dates.sort()[0] ?? null;
      }
    }
    return ctx;
  }
}

export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
