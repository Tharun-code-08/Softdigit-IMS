import { BadRequestException, Injectable } from '@nestjs/common';
import { repointComments } from '../../common/record-comments/repoint';
import { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { TenantContext } from '../../common/tenant/tenant-context';
import { gunzipSync, gzipSync } from 'zlib';
import { PrismaService } from '../../prisma/prisma.service';
import { BACKUP_SCHEMA_VERSION, type DryRunReport, type TenantBackupPayload } from './backup.constants';
import { decryptBackup, encryptBackup, isEncryptedBackup, type BackupKeyRing } from './backup-crypto';
import { copyErasures, withoutErased } from './crm-backup-more';
import { ERASURE_SALT, erasedAmong } from '../crm/erasure/erased-points';
import { crmListsAreValid, crmRows, exportCrm, restoreCrm, restoreLoyalty } from './crm-backup';
import { protectExport } from './export-policy';

/** Largest decompressed backup accepted for upload/restore. */
const MAX_BACKUP_JSON_BYTES = 256 * 1024 * 1024;
/** The largest file that can be fetched or uploaded again (backup.service, backup.controller). */
const MAX_BACKUP_FILE_BYTES = 100 * 1024 * 1024;

function jsonSafe<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, v) => {
      if (typeof v === 'bigint') return v.toString();
      if (v instanceof Prisma.Decimal) return v.toString();
      if (v instanceof Date) return v.toISOString();
      return v;
    }),
  ) as T;
}

@Injectable()
export class TenantBackupService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService = new ConfigService()) {}

  private keyRing(): BackupKeyRing {
    const keys = JSON.parse(this.config.getOrThrow<string>('BACKUP_ENCRYPTION_KEYS')) as Record<string, string>;
    return { active: this.config.getOrThrow<string>('BACKUP_ENCRYPTION_ACTIVE_KEY'), keys };
  }

  assertEncryptionReady(): void {
    encryptBackup(Buffer.alloc(0), this.keyRing());
  }

  /** Never writes a file that could not be read back: an older good copy is removed when a new one is made. */
  serializeBackup(payload: TenantBackupPayload, most = { json: MAX_BACKUP_JSON_BYTES, file: MAX_BACKUP_FILE_BYTES }) {
    const json = Buffer.from(JSON.stringify(protectExport(jsonSafe(payload))), 'utf8');
    const file = json.length > most.json ? null : encryptBackup(gzipSync(json), this.keyRing());
    if (!file || file.length > most.file) throw new BadRequestException('This workspace is too large for one backup file; no backup was produced');
    return file;
  }

  parseBackupBuffer(buffer: Buffer): TenantBackupPayload {
    let payload: TenantBackupPayload;
    try {
      if (buffer.length > MAX_BACKUP_JSON_BYTES) throw new Error('Backup input exceeds limit');
      if (isEncryptedBackup(buffer)) buffer = decryptBackup(buffer, this.keyRing());
      // Cap the inflated size so a small compressed upload cannot exhaust memory.
      const raw =
        buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b
          ? gunzipSync(buffer, { maxOutputLength: MAX_BACKUP_JSON_BYTES })
          : buffer;
      payload = JSON.parse(raw.toString('utf8')) as TenantBackupPayload;
    } catch {
      throw new BadRequestException('Backup file is invalid or too large');
    }
    if (!payload?.backupSchemaVersion || typeof payload.company !== 'object' || !payload.company || Array.isArray(payload.company)) {
      throw new BadRequestException('Invalid backup file format');
    }
    const entities = ['shops', 'storageLocations', 'suppliers', 'customers', 'products', 'productPlants', 'productSpecifications', 'stockSummaries', 'stockLedgers', 'purchaseOrders', 'purchaseOrderItems', 'goodsReceipts', 'goodsReceiptItems', 'goodsIssues', 'goodsIssueItems', 'salesOrders', 'salesOrderItems', 'invoices', 'paymentReceipts'] as const;
    if (payload.backupSchemaVersion !== BACKUP_SCHEMA_VERSION || entities.some((key) => !Array.isArray(payload[key]) || payload[key].length > 5000 || payload[key].some((row) => !row || typeof row !== 'object' || Array.isArray(row)))) {
      throw new BadRequestException('Unsupported backup schema or invalid entity collection');
    }
    if (!crmListsAreValid(payload)) throw new BadRequestException('Unsupported backup schema or invalid entity collection');
    return payload;
  }

  async exportCompany(companyId: string): Promise<TenantBackupPayload> {
    return this.prisma.$transaction(async (tx) => {
      const scoped = new TenantBackupService(tx as unknown as PrismaService, this.config);
      return scoped.exportCompanyRecords(companyId);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 120000 });
  }

  private async exportCompanyRecords(companyId: string): Promise<TenantBackupPayload> {
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    const shops = await this.prisma.shop.findMany({ take: 5001, where: { companyId } });
    const shopIds = shops.map((s) => s.id);

    const storageLocations = shopIds.length
      ? await this.prisma.storageLocation.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const suppliers = await this.prisma.supplier.findMany({ take: 5001, where: { companyId } });
    const customers = shopIds.length
      ? await this.prisma.customer.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const productPlants = shopIds.length
      ? await this.prisma.productPlant.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const productIds = [...new Set(productPlants.map((p) => p.productId))];
    const products = productIds.length
      ? await this.prisma.product.findMany({ take: 5001, where: { id: { in: productIds }, companyId } })
      : [];
    const productSpecifications = productIds.length
      ? await this.prisma.productSpecification.findMany({ take: 5001, where: { productId: { in: productIds } } })
      : [];
    const stockSummaries = shopIds.length
      ? await this.prisma.stockSummary.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const stockLedgers = shopIds.length
      ? await this.prisma.stockLedger.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const purchaseOrders = shopIds.length
      ? await this.prisma.purchaseOrderHeader.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const purchaseOrderItems = purchaseOrders.length
      ? await this.prisma.purchaseOrderItem.findMany({ take: 5001,
          where: { poHeaderId: { in: purchaseOrders.map((p) => p.id) } },
        })
      : [];
    const goodsReceipts = shopIds.length
      ? await this.prisma.goodsReceiptHeader.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const goodsReceiptItems = goodsReceipts.length
      ? await this.prisma.goodsReceiptItem.findMany({ take: 5001,
          where: { grHeaderId: { in: goodsReceipts.map((g) => g.id) } },
        })
      : [];
    const goodsIssues = shopIds.length
      ? await this.prisma.goodsIssueHeader.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const goodsIssueItems = goodsIssues.length
      ? await this.prisma.goodsIssueItem.findMany({ take: 5001,
          where: { giHeaderId: { in: goodsIssues.map((g) => g.id) } },
        })
      : [];
    const salesOrders = shopIds.length
      ? await this.prisma.salesOrderHeader.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const salesOrderItems = salesOrders.length
      ? await this.prisma.salesOrderItem.findMany({ take: 5001,
          where: { soHeaderId: { in: salesOrders.map((s) => s.id) } },
        })
      : [];
    const invoices = shopIds.length
      ? await this.prisma.invoiceHeader.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];
    const paymentReceipts = shopIds.length
      ? await this.prisma.paymentReceipt.findMany({ take: 5001, where: { shopId: { in: shopIds } } })
      : [];

    for (const rows of [shops, storageLocations, suppliers, customers, productPlants, products, productSpecifications,
      stockSummaries, stockLedgers, purchaseOrders, purchaseOrderItems, goodsReceipts, goodsReceiptItems,
      goodsIssues, goodsIssueItems, salesOrders, salesOrderItems, invoices, paymentReceipts]) {
      if (rows.length > 5000) throw new BadRequestException('Tenant backup exceeds the supported 5000-row entity limit; no partial backup was produced');
    }
    return protectExport(jsonSafe({
      backupSchemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      company,
      shops,
      storageLocations,
      suppliers,
      customers,
      products,
      productPlants,
      productSpecifications,
      stockSummaries,
      stockLedgers,
      purchaseOrders,
      purchaseOrderItems,
      goodsReceipts,
      goodsReceiptItems,
      goodsIssues,
      goodsIssueItems,
      salesOrders,
      salesOrderItems,
      invoices,
      paymentReceipts,
      ...(await exportCrm(this.prisma, companyId)),
    }));
  }

  buildDryRunReport(payload: TenantBackupPayload, targetCompany: { companyCode: string }): DryRunReport {
    const warnings: string[] = [];
    if (payload.backupSchemaVersion !== BACKUP_SCHEMA_VERSION) {
      warnings.push(
        `Backup schema v${payload.backupSchemaVersion} differs from current v${BACKUP_SCHEMA_VERSION}`,
      );
    }
    const sourceCompanyCode = (payload.company?.companyCode as string | undefined) ?? null;
    if (sourceCompanyCode && sourceCompanyCode !== targetCompany.companyCode) {
      warnings.push(
        `Backup source company ${sourceCompanyCode} differs from target ${targetCompany.companyCode}`,
      );
    }
    const counts = {
      shops: payload.shops?.length ?? 0,
      products: payload.products?.length ?? 0,
      purchaseOrders: payload.purchaseOrders?.length ?? 0,
      goodsReceipts: payload.goodsReceipts?.length ?? 0,
      goodsIssues: payload.goodsIssues?.length ?? 0,
      salesOrders: payload.salesOrders?.length ?? 0,
      invoices: payload.invoices?.length ?? 0,
      paymentReceipts: payload.paymentReceipts?.length ?? 0,
      leads: payload.crmLeads?.length ?? 0,
    };
    return {
      schemaVersion: payload.backupSchemaVersion,
      exportedAt: payload.exportedAt ?? null,
      sourceCompanyCode,
      targetCompanyCode: targetCompany.companyCode,
      counts,
      warnings,
      canApply: warnings.length === 0,
    };
  }

  async applyTenantReplace(
    companyId: string,
    payload: TenantBackupPayload,
    userId: string,
  ): Promise<{ recordsProcessed: number }> {
    // This legacy implementation deletes before restoring and cannot prove
    // statutory retention or legal-hold safety for a populated target.
    const target = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    // A replace deletes and recreates invoices with new ids, which would orphan their ledger vouchers.
    const books = await this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
    if (books?.status === 'ACTIVE') {
      throw new BadRequestException('The company keeps its books in the app; a replacing restore would break the ledger and is refused');
    }
    if (target.isActive || await this.prisma.shop.count({ where: { companyId } }) || await this.prisma.supplier.count({ where: { companyId } }) || await this.prisma.product.count({ where: { companyId } }) || await this.prisma.crmPerson.count({ where: { companyId } }) || await this.prisma.crmSetupVersion.count({ where: { companyId } })) {
      throw new BadRequestException('Restore requires an isolated inactive and empty recovery target; active tenant replacement is prohibited');
    }
    let processed = 0;
    // Whoever had their data deleted after the file was made does not come back with it. Their marks are kept by the
    // workspace the file is from, which is another company for the database's own rules.
    const from = String(payload.company.id ?? '');
    const deleted = from ? await TenantContext.runWithSystemAccess(async () => {
      const marks = await copyErasures(this.prisma, from);
      if (!marks) return null;
      // Somebody who was deleted before the file was made, and is in it, came back by themselves since.
      const madeAt = payload.exportedAt ? new Date(payload.exportedAt) : new Date(0);
      const erased = await erasedAmong(this.prisma, from, (payload.crmContactPoints ?? []).map((row) => String(row.value)));
      return { marks, values: new Set([...erased].filter(([, at]) => at > madeAt).map(([value]) => value)) };
    }) : null;
    const wanted = deleted ? withoutErased(payload, deleted.values) : payload;
    await this.prisma.$transaction(async (tx) => {
      processed = await this.applyTenantReplaceTx(tx, companyId, wanted, userId);
      if (deleted) await this.keepErasures(tx, companyId, deleted.marks);
    }, { timeout: 120_000 });
    return { recordsProcessed: processed };
  }

  private async keepErasures(tx: Prisma.TransactionClient, companyId: string, { salt, erasures, points }: NonNullable<Awaited<ReturnType<typeof copyErasures>>>): Promise<void> {
    const ids = new Map(erasures.map((row) => [String(row.id), randomUUID() as string]));
    await tx.companySetting.createMany({ data: [{ companyId, key: ERASURE_SALT, value: salt }], skipDuplicates: true });
    await tx.crmErasure.createMany({ data: erasures.map((row) => ({ id: ids.get(String(row.id))!, companyId, askedBy: String(row.askedBy), removed: row.removed as Prisma.InputJsonValue, createdAt: row.createdAt as Date })) });
    await tx.crmErasedPoint.createMany({ data: points.map((row) => ({ companyId, erasureId: ids.get(String(row.erasureId))!, hash: String(row.hash), createdAt: row.createdAt as Date })) });
  }

  private async applyTenantReplaceTx(
    tx: Prisma.TransactionClient,
    companyId: string,
    payload: TenantBackupPayload,
    userId: string,
  ) {
    const shops = await tx.shop.findMany({ where: { companyId }, select: { id: true } });
    const shopIds = shops.map((s) => s.id);
    // Orders, receipts, goods issues and sales orders are made again with new ids, so a backup's ids stop matching
    // after one restore. Their numbers do not change (unique within a store): remember which id each number has now,
    // for their comments.
    const poNow = await tx.purchaseOrderHeader.findMany({ where: { shopId: { in: shopIds } }, select: { id: true, shopId: true, poNumber: true } });
    const grNow = await tx.goodsReceiptHeader.findMany({ where: { shopId: { in: shopIds } }, select: { id: true, shopId: true, grNumber: true } });
    const poIdsNow = new Map(poNow.map((row) => [`${row.shopId}|${row.poNumber}`, row.id]));
    const grIdsNow = new Map(grNow.map((row) => [`${row.shopId}|${row.grNumber}`, row.id]));
    const giNow = await tx.goodsIssueHeader.findMany({ where: { shopId: { in: shopIds } }, select: { id: true, shopId: true, giNumber: true } });
    const soNow = await tx.salesOrderHeader.findMany({ where: { shopId: { in: shopIds } }, select: { id: true, shopId: true, soNumber: true } });
    const giIdsNow = new Map(giNow.map((row) => [`${row.shopId}|${row.giNumber}`, row.id]));
    const soIdsNow = new Map(soNow.map((row) => [`${row.shopId}|${row.soNumber}`, row.id]));
    const poComments = new Map<string, string>();
    const grComments = new Map<string, string>();
    const giComments = new Map<string, string>();
    const soComments = new Map<string, string>();
    // Product codes are unique per company (#241). Note which products this
    // company owns before its plant links are cleared, so the restore only
    // overwrites those.
    const ownedProducts = await tx.product.findMany({ where: { companyId }, select: { id: true } });
    const ownedProductIds = new Set(ownedProducts.map((p) => p.id));
    if (shopIds.length) {
      await tx.paymentReceipt.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.invoiceHeader.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.salesOrderItem.deleteMany({ where: { header: { shopId: { in: shopIds } } } });
      await tx.salesOrderHeader.deleteMany({ where: { shopId: { in: shopIds } } });
      // Unused stock returned against these issues points at their lines (RESTRICT), so the returns go first (their lines go with them).
      await tx.goodsIssueReturn.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.goodsIssueItem.deleteMany({ where: { header: { shopId: { in: shopIds } } } });
      await tx.goodsIssueHeader.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.goodsReceiptItem.deleteMany({ where: { header: { shopId: { in: shopIds } } } });
      await tx.goodsReceiptHeader.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.purchaseOrderItem.deleteMany({ where: { header: { shopId: { in: shopIds } } } });
      await tx.purchaseOrderHeader.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.stockLedger.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.stockSummary.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.customer.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.storageLocation.deleteMany({ where: { shopId: { in: shopIds } } });
      await tx.productPlant.deleteMany({ where: { shopId: { in: shopIds } } });
    }
    await tx.supplier.deleteMany({ where: { companyId } });

    const shopIdMap = new Map<string, string>();
    for (const row of payload.shops ?? []) {
      const shopNumber = String(row.shopNumber ?? '');
      const existing = await tx.shop.findFirst({ where: { companyId, shopNumber } });
      const data = {
        shopNumber,
        shopName: String(row.shopName ?? shopNumber),
        taxId: (row.taxId as string | null) ?? null,
        address: String(row.address ?? ''),
        contactPerson: String(row.contactPerson ?? ''),
        mobile: String(row.mobile ?? ''),
        email: String(row.email ?? ''),
        companyId,
        isActive: Boolean(row.isActive ?? true),
        costingMethod: (row.costingMethod as never) ?? 'AVERAGE',
        functionalCurrency: String(row.functionalCurrency ?? 'USD'),
        updatedById: userId,
      };
      const saved = existing
        ? await tx.shop.update({ where: { id: existing.id }, data })
        : await tx.shop.create({ data: { ...data, createdById: userId } });
      shopIdMap.set(String(row.id), saved.id);
    }

    const storageLocationIdMap = new Map<string, string>();
    for (const row of payload.storageLocations ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      if (!shopId) continue;
      const code = String(row.code ?? 'DEFAULT');
      const saved = await tx.storageLocation.upsert({
        where: { shopId_code: { shopId, code } },
        create: {
          shopId,
          code,
          name: String(row.name ?? code),
          description: (row.description as string | null) ?? null,
          isActive: Boolean(row.isActive ?? true),
          createdById: userId,
        },
        update: {
          name: String(row.name ?? code),
          description: (row.description as string | null) ?? null,
          isActive: Boolean(row.isActive ?? true),
          updatedById: userId,
        },
      });
      storageLocationIdMap.set(String(row.id), saved.id);
    }

    const productIdMap = new Map<string, string>();
    for (const row of payload.products ?? []) {
      const productCode = String(row.productCode ?? '');
      const existing = await tx.product.findUnique({ where: { companyId_productCode: { companyId, productCode } } });
      if (existing && !ownedProductIds.has(existing.id)) {
        throw new BadRequestException(`Product code ${productCode} is not available`);
      }
      const data = {
        productCode,
        description: String(row.description ?? productCode),
        uom: String(row.uom ?? 'pcs'),
        category: String(row.category ?? 'General'),
        hsnCode: (row.hsnCode as string | null) ?? null,
        materialGroup: (row.materialGroup as string | null) ?? null,
        drawingReference: (row.drawingReference as string | null) ?? null,
        brand: (row.brand as string | null) ?? null,
        taxPreference: (row.taxPreference as never) ?? 'TAXABLE',
        purchasePrice: new Prisma.Decimal(String(row.purchasePrice ?? 0)),
        sellingPrice: new Prisma.Decimal(String(row.sellingPrice ?? 0)),
        isActive: Boolean(row.isActive ?? true),
        updatedById: userId,
      };
      const saved = existing
        ? await tx.product.update({ where: { id: existing.id }, data })
        : await tx.product.create({ data: { ...data, companyId, createdById: userId } });
      productIdMap.set(String(row.id), saved.id);
    }

    for (const row of payload.productSpecifications ?? []) {
      const productId = productIdMap.get(String(row.productId));
      if (!productId) continue;
      await tx.productSpecification.create({
        data: {
          productId,
          label: String(row.label ?? 'Spec'),
          value: String(row.value ?? ''),
          sortOrder: Number(row.sortOrder ?? 0),
        },
      });
    }

    for (const row of payload.suppliers ?? []) {
      await tx.supplier.create({
        data: {
          supplierCode: String(row.supplierCode ?? `SUP-${Date.now()}`),
          supplierName: String(row.supplierName ?? 'Supplier'),
          companyId,
          taxId: (row.taxId as string | null) ?? null,
          vatNumber: (row.vatNumber as string | null) ?? null,
          rating: Number(row.rating ?? 0),
          categories: (row.categories as string[]) ?? [],
          contactPerson: (row.contactPerson as string | null) ?? null,
          email: (row.email as string | null) ?? null,
          phone: (row.phone as string | null) ?? null,
          street: (row.street as string | null) ?? null,
          city: (row.city as string | null) ?? null,
          state: (row.state as string | null) ?? null,
          postalCode: (row.postalCode as string | null) ?? null,
          country: (row.country as string | null) ?? null,
          paymentTerms: (row.paymentTerms as string | null) ?? null,
          bankName: (row.bankName as string | null) ?? null,
          accountNumber: (row.accountNumber as string | null) ?? null,
          routingNumber: (row.routingNumber as string | null) ?? null,
          iban: (row.iban as string | null) ?? null,
          isActive: Boolean(row.isActive ?? true),
          createdById: userId,
        },
      });
    }

    const customerIdMap = new Map<string, string>();
    for (const row of payload.customers ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      if (!shopId) continue;
      const saved = await tx.customer.create({
        data: {
          shopId,
          customerCode: String(row.customerCode ?? `C-${Date.now()}`),
          customerName: String(row.customerName ?? 'Customer'),
          email: (row.email as string | null) ?? null,
          phone: (row.phone as string | null) ?? null,
          taxId: (row.taxId as string | null) ?? null,
          street: (row.street as string | null) ?? null,
          city: (row.city as string | null) ?? null,
          state: (row.state as string | null) ?? null,
          postalCode: (row.postalCode as string | null) ?? null,
          country: (row.country as string | null) ?? null,
          isActive: Boolean(row.isActive ?? true),
          createdById: userId,
        },
      });
      customerIdMap.set(String(row.id), saved.id);
    }

    for (const row of payload.productPlants ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      const productId = productIdMap.get(String(row.productId));
      if (!shopId || !productId) continue;
      const storageLocationId = row.storageLocationId
        ? storageLocationIdMap.get(String(row.storageLocationId)) ?? null
        : null;
      await tx.productPlant.upsert({
        where: { productId_shopId: { productId, shopId } },
        create: {
          productId,
          shopId,
          storageLocationId,
          openingStock: new Prisma.Decimal(String(row.openingStock ?? 0)),
          minStockLevel: new Prisma.Decimal(String(row.minStockLevel ?? row.reorderLevel ?? 0)),
          maxStockLevel:
            row.maxStockLevel != null || row.maxStock != null
              ? new Prisma.Decimal(String(row.maxStockLevel ?? row.maxStock ?? 0))
              : null,
          reorderQty:
            row.reorderQty != null ? new Prisma.Decimal(String(row.reorderQty)) : null,
          isActive: Boolean(row.isActive ?? true),
          createdById: userId,
        },
        update: {
          openingStock: new Prisma.Decimal(String(row.openingStock ?? 0)),
          minStockLevel: new Prisma.Decimal(String(row.minStockLevel ?? row.reorderLevel ?? 0)),
          maxStockLevel:
            row.maxStockLevel != null || row.maxStock != null
              ? new Prisma.Decimal(String(row.maxStockLevel ?? row.maxStock ?? 0))
              : null,
          reorderQty:
            row.reorderQty != null ? new Prisma.Decimal(String(row.reorderQty)) : null,
          storageLocationId,
          isActive: Boolean(row.isActive ?? true),
          updatedById: userId,
        },
      });
    }

    const poIdMap = new Map<string, string>();
    for (const row of payload.purchaseOrders ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      if (!shopId) continue;
      const saved = await tx.purchaseOrderHeader.create({
        data: {
          poNumber: String(row.poNumber ?? `PO-${Date.now()}`),
          poDate: new Date(String(row.poDate ?? new Date().toISOString())),
          shopId,
          supplier: String(row.supplier ?? row.supplierName ?? 'Supplier'),
          status: (row.status as never) ?? 'DRAFT',
          remarks: (row.remarks as string | null) ?? null,
          currency: String(row.currency ?? 'USD'),
          discountAmount: new Prisma.Decimal(String(row.discountAmount ?? 0)),
          taxAmount: new Prisma.Decimal(String(row.taxAmount ?? 0)),
          totalValue: new Prisma.Decimal(String(row.totalValue ?? 0)),
          createdById: userId,
        },
      });
      poIdMap.set(String(row.id), saved.id);
      poComments.set(String(row.id), saved.id);
      const poBefore = poIdsNow.get(`${shopId}|${row.poNumber}`);
      if (poBefore) poComments.set(poBefore, saved.id);
    }
    for (const row of payload.purchaseOrderItems ?? []) {
      const poHeaderId = poIdMap.get(String(row.poHeaderId));
      const productId = productIdMap.get(String(row.productId));
      if (!poHeaderId || !productId) continue;
      await tx.purchaseOrderItem.create({
        data: {
          poHeaderId,
          productId,
          currentStock: new Prisma.Decimal(String(row.currentStock ?? 0)),
          minStock: new Prisma.Decimal(String(row.minStock ?? 0)),
          suggestedQty: new Prisma.Decimal(String(row.suggestedQty ?? row.orderQty ?? 0)),
          orderQty: new Prisma.Decimal(String(row.orderQty ?? 0)),
          rate: new Prisma.Decimal(String(row.rate ?? row.unitRate ?? 0)),
          discountAmount: new Prisma.Decimal(String(row.discountAmount ?? 0)),
          taxRate: new Prisma.Decimal(String(row.taxRate ?? row.taxPercent ?? 0)),
          taxAmount: new Prisma.Decimal(String(row.taxAmount ?? 0)),
          lineValue: new Prisma.Decimal(String(row.lineValue ?? 0)),
          createdById: userId,
        },
      });
    }

    for (const row of payload.stockLedgers ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      const productId = productIdMap.get(String(row.productId));
      if (!shopId || !productId) continue;
      await tx.stockLedger.create({
        data: {
          transactionType: (row.transactionType as never) ?? 'ADJUSTMENT',
          transactionRef: String(row.transactionRef ?? 'RESTORE'),
          transactionDate: new Date(String(row.transactionDate ?? new Date().toISOString())),
          shopId,
          productId,
          inQty: new Prisma.Decimal(String(row.inQty ?? 0)),
          outQty: new Prisma.Decimal(String(row.outQty ?? 0)),
          balanceQty: new Prisma.Decimal(String(row.balanceQty ?? 0)),
          unitRate:
            row.unitRate != null ? new Prisma.Decimal(String(row.unitRate)) : null,
          value: row.value != null ? new Prisma.Decimal(String(row.value)) : null,
          remarks: (row.remarks as string | null) ?? null,
          idempotencyKey: (row.idempotencyKey as string | null) ?? null,
          createdById: userId,
        },
      });
    }

    // After the ledger: each ledger row's trigger adds its quantity to the stock on hand, so the summaries'
    // quantities written first would be counted twice. Written last, they set the stock on hand and average cost
    // the backup recorded; the stock value stays the sum of the restored ledger values.
    for (const row of payload.stockSummaries ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      const productId = productIdMap.get(String(row.productId));
      if (!shopId || !productId) continue;
      await tx.stockSummary.upsert({
        where: { shopId_productId: { shopId, productId } },
        create: {
          shopId,
          productId,
          currentStock: new Prisma.Decimal(String(row.currentStock ?? 0)),
          avgCost: new Prisma.Decimal(String(row.avgCost ?? 0)),
          lastMovementAt: new Date(String(row.lastMovementAt ?? new Date().toISOString())),
          createdById: userId,
        },
        update: {
          currentStock: new Prisma.Decimal(String(row.currentStock ?? 0)),
          avgCost: new Prisma.Decimal(String(row.avgCost ?? 0)),
          lastMovementAt: new Date(String(row.lastMovementAt ?? new Date().toISOString())),
          updatedById: userId,
        },
      });
    }

    const grIdMap = new Map<string, string>();
    for (const row of payload.goodsReceipts ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      if (!shopId) continue;
      const purchaseOrderId = row.purchaseOrderId
        ? poIdMap.get(String(row.purchaseOrderId)) ?? null
        : null;
      const saved = await tx.goodsReceiptHeader.create({
        data: {
          grNumber: String(row.grNumber ?? `GR-${Date.now()}`),
          grDate: new Date(String(row.grDate ?? new Date().toISOString())),
          shopId,
          supplierName: String(row.supplierName ?? 'Supplier'),
          purchaseOrderId,
          supplierRef: (row.supplierRef as string | null) ?? null,
          remarks: (row.remarks as string | null) ?? null,
          status: (row.status as never) ?? 'DRAFT',
          postedAt: row.postedAt ? new Date(String(row.postedAt)) : null,
          totalValue:
            row.totalValue != null ? new Prisma.Decimal(String(row.totalValue)) : null,
          createdById: userId,
        },
      });
      grIdMap.set(String(row.id), saved.id);
      grComments.set(String(row.id), saved.id);
      const grBefore = grIdsNow.get(`${shopId}|${row.grNumber}`);
      if (grBefore) grComments.set(grBefore, saved.id);
    }
    for (const row of payload.goodsReceiptItems ?? []) {
      const grHeaderId = grIdMap.get(String(row.grHeaderId));
      const productId = productIdMap.get(String(row.productId));
      if (!grHeaderId || !productId) continue;
      await tx.goodsReceiptItem.create({
        data: {
          grHeaderId,
          productId,
          quantity: new Prisma.Decimal(String(row.quantity ?? 0)),
          uom: String(row.uom ?? 'pcs'),
          purchaseRate: new Prisma.Decimal(String(row.purchaseRate ?? 0)),
          lineValue: new Prisma.Decimal(String(row.lineValue ?? 0)),
          batchNumber: (row.batchNumber as string | null) ?? null,
          serialNumber: (row.serialNumber as string | null) ?? null,
          createdById: userId,
        },
      });
    }

    const giIdMap = new Map<string, string>();
    for (const row of payload.goodsIssues ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      if (!shopId) continue;
      const saved = await tx.goodsIssueHeader.create({
        data: {
          giNumber: String(row.giNumber ?? `GI-${Date.now()}`),
          giDate: new Date(String(row.giDate ?? new Date().toISOString())),
          shopId,
          issueType: String(row.issueType ?? row.issueReason ?? 'Others'),
          issueReason: String(row.issueReason ?? row.issueType ?? 'RESTORE'),
          otherReason: (row.otherReason as string | null) ?? null,
          remarks: (row.remarks as string | null) ?? null,
          status: (row.status as never) ?? 'DRAFT',
          postedAt: row.postedAt ? new Date(String(row.postedAt)) : null,
          createdById: userId,
        },
      });
      giIdMap.set(String(row.id), saved.id);
      giComments.set(String(row.id), saved.id);
      const giBefore = giIdsNow.get(`${shopId}|${row.giNumber}`);
      if (giBefore) giComments.set(giBefore, saved.id);
    }
    for (const row of payload.goodsIssueItems ?? []) {
      const giHeaderId = giIdMap.get(String(row.giHeaderId));
      const productId = productIdMap.get(String(row.productId));
      if (!giHeaderId || !productId) continue;
      await tx.goodsIssueItem.create({
        data: {
          giHeaderId,
          productId,
          quantity: new Prisma.Decimal(String(row.quantity ?? 0)),
          uom: String(row.uom ?? 'pcs'),
          availableStockSnapshot: new Prisma.Decimal(
            String(row.availableStockSnapshot ?? row.quantity ?? 0),
          ),
          createdById: userId,
        },
      });
    }

    const soIdMap = new Map<string, string>();
    for (const row of payload.salesOrders ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      const customerId = customerIdMap.get(String(row.customerId));
      if (!shopId || !customerId) continue;
      const saved = await tx.salesOrderHeader.create({
        data: {
          soNumber: String(row.soNumber ?? `SO-${Date.now()}`),
          orderDate: new Date(String(row.orderDate ?? new Date().toISOString())),
          expectedDate: row.expectedDate ? new Date(String(row.expectedDate)) : null,
          customerId,
          shopId,
          status: (row.status as never) ?? 'DRAFT',
          fulfillmentStatus: (row.fulfillmentStatus as never) ?? 'NONE',
          remarks: (row.remarks as string | null) ?? null,
          currency: String(row.currency ?? 'USD'),
          fxRateUsed:
            row.fxRateUsed != null ? new Prisma.Decimal(String(row.fxRateUsed)) : null,
          discountAmount: new Prisma.Decimal(String(row.discountAmount ?? 0)),
          taxAmount: new Prisma.Decimal(String(row.taxAmount ?? 0)),
          totalValue:
            row.totalValue != null ? new Prisma.Decimal(String(row.totalValue)) : null,
          createdById: userId,
        },
      });
      soIdMap.set(String(row.id), saved.id);
      soComments.set(String(row.id), saved.id);
      const soBefore = soIdsNow.get(`${shopId}|${row.soNumber}`);
      if (soBefore) soComments.set(soBefore, saved.id);
    }
    const crmIds = await restoreCrm(tx, companyId, payload, { shops: shopIdMap, customers: customerIdMap, products: productIdMap });
    // Products are matched by code and keep their ids, unless one had to be made again.
    await repointComments(tx, companyId, {
      PURCHASE_ORDER: poComments,
      GOODS_RECEIPT: grComments,
      GOODS_ISSUE: giComments,
      SALES_ORDER: soComments,
      PRODUCT: productIdMap,
      LEAD: crmIds.leads,
      DEAL: crmIds.deals,
    });
    for (const row of payload.salesOrderItems ?? []) {
      const soHeaderId = soIdMap.get(String(row.soHeaderId));
      const productId = productIdMap.get(String(row.productId));
      if (!soHeaderId || !productId) continue;
      await tx.salesOrderItem.create({
        data: {
          soHeaderId,
          lineNo: row.lineNo == null ? null : Number(row.lineNo),
          productId,
          quantity: new Prisma.Decimal(String(row.quantity ?? row.orderQty ?? 0)),
          shippedQty: new Prisma.Decimal(String(row.shippedQty ?? row.fulfilledQty ?? 0)),
          uom: String(row.uom ?? 'pcs'),
          unitPrice: new Prisma.Decimal(String(row.unitPrice ?? row.rate ?? 0)),
          discountAmount: new Prisma.Decimal(String(row.discountAmount ?? 0)),
          taxRate: new Prisma.Decimal(String(row.taxRate ?? 0)),
          taxAmount: new Prisma.Decimal(String(row.taxAmount ?? 0)),
          lineValue: new Prisma.Decimal(String(row.lineValue ?? 0)),
          createdById: userId,
        },
      });
    }

    const invoiceIdMap = new Map<string, string>();
    for (const row of payload.invoices ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      const customerId = customerIdMap.get(String(row.customerId));
      if (!shopId || !customerId) continue;
      const salesOrderId = row.salesOrderId
        ? soIdMap.get(String(row.salesOrderId)) ?? null
        : null;
      const saved = await tx.invoiceHeader.create({
        data: {
          invoiceNumber: String(row.invoiceNumber ?? `INV-${Date.now()}`),
          invoiceDate: new Date(String(row.invoiceDate ?? new Date().toISOString())),
          salesOrderId,
          customerId,
          shopId,
          status: (row.status as never) ?? 'DRAFT',
          currency: String(row.currency ?? 'USD'),
          fxRateUsed:
            row.fxRateUsed != null ? new Prisma.Decimal(String(row.fxRateUsed)) : null,
          discountAmount: new Prisma.Decimal(String(row.discountAmount ?? 0)),
          taxAmount: new Prisma.Decimal(String(row.taxAmount ?? 0)),
          totalValue: new Prisma.Decimal(String(row.totalValue ?? 0)),
          paidValue: new Prisma.Decimal(String(row.paidValue ?? 0)),
          dueDate: row.dueDate ? new Date(String(row.dueDate)) : null,
          remarks: (row.remarks as string | null) ?? null,
          fromTill: row.fromTill === true,
          createdById: userId,
        },
      });
      invoiceIdMap.set(String(row.id), saved.id);
    }
    await restoreLoyalty(tx, companyId, payload, { shops: shopIdMap, customers: customerIdMap, invoices: invoiceIdMap });
    // Who reversed a receipt stays on it when they are somebody of this company.
    const members = new Set((await tx.companyMembership.findMany({ where: { companyId }, select: { userId: true } })).map((one) => one.userId));
    for (const row of payload.paymentReceipts ?? []) {
      const shopId = shopIdMap.get(String(row.shopId));
      const invoiceId = invoiceIdMap.get(String(row.invoiceId));
      if (!shopId || !invoiceId) continue;
      await tx.paymentReceipt.create({
        data: {
          receiptNumber: String(row.receiptNumber ?? `RCPT-${Date.now()}`),
          receiptDate: new Date(String(row.receiptDate ?? new Date().toISOString())),
          invoiceId,
          shopId,
          amount: new Prisma.Decimal(String(row.amount ?? 0)),
          currency: String(row.currency ?? 'USD'),
          fxRateUsed:
            row.fxRateUsed != null ? new Prisma.Decimal(String(row.fxRateUsed)) : null,
          method: (row.method as string | null) ?? null,
          reference: (row.reference as string | null) ?? null,
          remarks: (row.remarks as string | null) ?? null,
          reversedAt: row.reversedAt ? new Date(String(row.reversedAt)) : null,
          reversedById: members.has(String(row.reversedById)) ? String(row.reversedById) : null,
          reversalReason: (row.reversalReason as string | null) ?? null,
          createdById: userId,
        },
      });
    }

    const processed =
      (payload.shops?.length ?? 0) +
      (payload.storageLocations?.length ?? 0) +
      (payload.products?.length ?? 0) +
      (payload.productSpecifications?.length ?? 0) +
      (payload.suppliers?.length ?? 0) +
      (payload.customers?.length ?? 0) +
      (payload.productPlants?.length ?? 0) +
      (payload.stockSummaries?.length ?? 0) +
      (payload.stockLedgers?.length ?? 0) +
      (payload.purchaseOrders?.length ?? 0) +
      (payload.purchaseOrderItems?.length ?? 0) +
      (payload.goodsReceipts?.length ?? 0) +
      (payload.goodsReceiptItems?.length ?? 0) +
      (payload.goodsIssues?.length ?? 0) +
      (payload.goodsIssueItems?.length ?? 0) +
      (payload.salesOrders?.length ?? 0) +
      (payload.salesOrderItems?.length ?? 0) +
      (payload.invoices?.length ?? 0) +
      (payload.paymentReceipts?.length ?? 0) +
      crmRows(payload);
    return processed;
  }
}
