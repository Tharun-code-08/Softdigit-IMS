import { Injectable, Logger } from '@nestjs/common';
import { AuditAction, CostingMethod, ImportDomain, ImportJob, ImportStatus, OpeningBalanceAccountType, Prisma, TaxPreference, TransactionType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { countActiveSkus, limitsFor, loadLimitOverride } from '../../common/plans/plan-override';
import { TenantContext } from '../../common/tenant/tenant-context';
import { isWriteConflict } from '../../common/utils/serializable-tx';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SubscriptionService } from '../billing/subscription.service';
import { OpeningBalanceLedgerService } from '../opening-balances/opening-balance-ledger.service';
import { CostingService } from '../stock/costing.service';
import { StockService } from '../stock/stock.service';
import type { ColumnMapping } from './column-mapping';
import { ImportContextService, chunks, type ImportJobOptions } from './import-context.service';
import { ImportQuotaService } from './import-quota.service';
import { validateRows } from './import-validation';
import { ImportValidationService } from './import-validation.service';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import { importedStockLines } from './import-stock-voucher';

/** A deterministic problem: retrying cannot help, so the import is marked FAILED. */
export class ImportCommitError extends Error {
  constructor(readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

type Link = { rowNumber: number; entityType: string; entityId: string; operation: 'CREATED' | 'POSTED'; reference?: string | null };
type CommitRow = { rowNumber: number; normalized: Record<string, unknown> };
type CommitCtx = { tx: Prisma.TransactionClient; job: ImportJob; rows: CommitRow[]; links: Link[]; tick: (n: number) => Promise<void> };

const ledgerKey = (jobId: string, row: number) => `import:${jobId}:${row}`;
export const reversalKey = (jobId: string, row: number) => `import-reversal:${jobId}:${row}`;
const shortId = (id: string) => id.replace(/-/g, '').slice(0, 12).toUpperCase();
const asDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Transient database failures that a retry of the whole commit may get past. */
export function isTransient(err: unknown): boolean {
  if (isWriteConflict(err)) return true;
  if (err instanceof Prisma.PrismaClientKnownRequestError) return ['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028'].includes(err.code);
  if (err instanceof Prisma.PrismaClientInitializationError || err instanceof Prisma.PrismaClientRustPanicError) return true;
  const message = err instanceof Error ? err.message : String(err);
  return /ECONNRESET|ECONNREFUSED|Connection terminated|could not serialize|deadlock detected|Transaction already closed|timeout/i.test(message);
}

/**
 * Writes a confirmed import. The whole import is one transaction, holding a
 * per-import advisory lock and re-checking the status, so:
 * - either every row lands, with its links, ledger rows and quota usage, or none does;
 * - a worker that dies mid-way leaves nothing behind (PostgreSQL rolls back);
 * - a retry, or a second worker, waits on the lock and then finds the import done.
 * Rows are validated again inside the transaction against current data, so a
 * record created since validation (a duplicate SKU, stock that moved) fails the
 * import cleanly instead of half-applying it.
 */
@Injectable()
export class ImportCommitService {
  private readonly logger = new Logger(ImportCommitService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contexts: ImportContextService,
    private readonly validation: ImportValidationService,
    private readonly stock: StockService,
    private readonly costing: CostingService,
    private readonly ledger: OpeningBalanceLedgerService,
    private readonly subscriptions: SubscriptionService,
    private readonly quotas: ImportQuotaService,
    private readonly audit: AuditService,
    private readonly vouchers: DocumentVoucherService,
  ) {}

  private progress(importJobId: string, data: Prisma.ImportJobUpdateManyMutationInput) {
    // Outside the commit transaction: progress never implies committed data.
    return TenantContext.detached(() => this.prisma.importJob.updateMany({ where: { id: importJobId, status: ImportStatus.IMPORTING }, data }));
  }

  /**
   * @param final  the queue's last attempt: a transient failure then marks the
   *               import FAILED instead of leaving it for another retry.
   */
  async commit(importJobId: string, opts: { final?: boolean } = {}): Promise<void> {
    const job = await this.prisma.importJob.findUnique({ where: { id: importJobId } });
    if (!job || job.status !== ImportStatus.IMPORTING) return;
    await this.prisma.importJob.updateMany({ where: { id: job.id, status: ImportStatus.IMPORTING }, data: { commitAttempts: { increment: 1 }, startedAt: job.startedAt ?? new Date(), stage: 'Checking rows again' } });
    try {
      const outcome = await this.write(job);
      if (!outcome) return;
      await this.audit.log({
        companyId: job.companyId,
        userId: job.confirmedBy ?? job.createdBy,
        action: AuditAction.IMPORT_COMPLETED,
        entityType: 'ImportJob',
        entityId: job.id,
        oldValues: { status: ImportStatus.IMPORTING },
        newValues: { status: outcome.status, domain: job.domain, checksum: job.fileChecksum, committedRows: outcome.committed, skippedRows: outcome.skipped, reconciliation: outcome.reconciliation as Prisma.InputJsonValue },
        metadata: { worker: true, confirmedBy: job.confirmedBy },
      });
    } catch (err) {
      if (isTransient(err) && !opts.final) {
        this.logger.warn(`Import ${job.id} commit hit a transient error; it will be retried: ${(err as Error).message}`);
        await this.progress(job.id, { stage: 'Retrying after a database error' });
        throw err;
      }
      const code = err instanceof ImportCommitError ? err.code : 'COMMIT_FAILED';
      const message = err instanceof ImportCommitError ? err.message : `The import could not be written and nothing was changed: ${(err as Error).message}`.slice(0, 1_000);
      this.logger.error(`Import ${job.id} failed: ${(err as Error).message}`);
      await this.prisma.importJob.updateMany({ where: { id: job.id, status: ImportStatus.IMPORTING }, data: { status: ImportStatus.FAILED, stage: 'Import failed; nothing was written', errorCode: code, errorMessage: message, progressDone: 0 } });
      await this.audit.log({ companyId: job.companyId, userId: job.confirmedBy ?? job.createdBy, action: AuditAction.IMPORT_FAILED, entityType: 'ImportJob', entityId: job.id, oldValues: { status: ImportStatus.IMPORTING }, newValues: { status: ImportStatus.FAILED, code, message }, metadata: { worker: true } });
    }
  }

  private async write(job: ImportJob) {
    const options = (job.options ?? {}) as ImportJobOptions;
    const staged = await this.validation.loadRows(job.id);
    const timeout = Math.min(600_000, 60_000 + staged.length * 25);
    let processed = 0;
    let lastReported = 0;
    const tick = async (n: number) => {
      processed += n;
      if (processed - lastReported >= 200 || processed === staged.length) {
        lastReported = processed;
        await this.progress(job.id, { progressDone: processed, stage: 'Writing records' });
      }
    };

    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`import-commit:${job.id}`}, 0))`;
        // Re-read under the lock: another worker may have finished it.
        const current = await tx.importJob.findUnique({ where: { id: job.id }, select: { status: true } });
        if (current?.status !== ImportStatus.IMPORTING) return null;

        const ctx = await this.contexts.build(tx, { companyId: job.companyId, domain: job.domain, mapping: job.mapping as ColumnMapping, headers: job.headers as string[], options }, staged);
        const fresh = validateRows(job.domain, staged, ctx);
        const previouslyValid = new Set(staged.filter((r) => r.status === 'VALID').map((r) => r.rowNumber));
        const regressed = fresh.rows.filter((r) => previouslyValid.has(r.rowNumber) && r.status !== 'VALID');
        if (regressed.length) {
          const first = fresh.issues.find((i) => i.rowNumber === regressed[0].rowNumber && (i.severity === 'ERROR' || i.severity === 'CRITICAL'));
          throw new ImportCommitError('STALE_VALIDATION', `${regressed.length} row(s) are no longer valid because your data changed since validation (row ${regressed[0].rowNumber}: ${first?.message ?? 'invalid'}). Validate the import again.`);
        }
        if (fresh.issues.some((i) => i.severity === 'CRITICAL')) {
          throw new ImportCommitError('STALE_VALIDATION', fresh.issues.find((i) => i.severity === 'CRITICAL')!.message);
        }
        const valid = fresh.rows.filter((r) => r.status === 'VALID' && r.normalized);
        const skipped = fresh.rows.length - valid.length;
        if (skipped > 0 && !options.skipInvalidRows) throw new ImportCommitError('STALE_VALIDATION', 'Some rows are not valid; validate the import again');
        if (!valid.length) throw new ImportCommitError('NO_VALID_ROWS', 'No row is valid; nothing was imported');

        const commitCtx: CommitCtx = { tx, job, rows: valid.map((r) => ({ rowNumber: r.rowNumber, normalized: r.normalized! })), links: [], tick };
        const reconciliation = await this.writers[job.domain](commitCtx);

        for (const batch of chunks(commitCtx.links, 2_000)) {
          await tx.importRecordLink.createMany({ data: batch.map((l) => ({ importJobId: job.id, companyId: job.companyId, rowNumber: l.rowNumber, entityType: l.entityType, entityId: l.entityId, operation: l.operation, reference: l.reference ?? null })) });
        }
        const committedNumbers = valid.map((r) => r.rowNumber);
        for (const batch of chunks(committedNumbers, 5_000)) {
          await tx.importRow.updateMany({ where: { importJobId: job.id, rowNumber: { in: batch } }, data: { status: 'COMMITTED' } });
        }
        if (skipped) await tx.importRow.updateMany({ where: { importJobId: job.id, status: { in: ['INVALID', 'DUPLICATE', 'PENDING'] } }, data: { status: 'SKIPPED' } });
        await this.quotas.recordRows(tx, job.companyId, valid.length);
        const status = skipped > 0 || job.warningCount > 0 ? ImportStatus.COMPLETED_WITH_WARNINGS : ImportStatus.COMPLETED;
        // The first and only write to the job row in this transaction (progress
        // updates run outside it and would otherwise wait on this row lock).
        await tx.importJob.update({
          where: { id: job.id },
          data: {
            status,
            stage: skipped ? `Imported ${valid.length} rows; ${skipped} skipped` : `Imported ${valid.length} rows`,
            committedRows: valid.length,
            skippedRows: skipped,
            completedAt: new Date(),
            progressDone: staged.length,
            progressTotal: staged.length,
            options: { ...options, reconciliation } as Prisma.InputJsonValue,
            errorCode: null,
            errorMessage: null,
          },
        });
        return { status, committed: valid.length, skipped, reconciliation };
      },
      { timeout, maxWait: 30_000 },
    );
  }

  private readonly writers: Record<ImportDomain, (c: CommitCtx) => Promise<Record<string, unknown>>> = {
    PRODUCTS: (c) => this.writeProducts(c),
    SUPPLIERS: (c) => this.writeSuppliers(c),
    CUSTOMERS: (c) => this.writeCustomers(c),
    OPENING_STOCK: (c) => this.writeOpeningStock(c),
    OPENING_BALANCES: (c) => this.writeOpeningBalances(c),
  };

  private async writeProducts({ tx, job, rows, links, tick }: CommitCtx) {
    const actor = job.confirmedBy ?? job.createdBy;
    // The plan's SKU limit, checked under the same lock product creation uses.
    await this.subscriptions.assertSkuLimit(job.companyId, tx);
    const company = await tx.company.findUnique({ where: { id: job.companyId }, select: { subscriptionPlan: true } });
    const max = limitsFor(company!.subscriptionPlan, await loadLimitOverride(tx, job.companyId)).maxSkus;
    if (max !== null) {
      const current = await countActiveSkus(tx, job.companyId);
      if (current + rows.length > max) throw new ImportCommitError('SKU_LIMIT_EXCEEDED', `Your plan allows ${max} products; importing ${rows.length} more would exceed it`);
    }
    for (const batch of chunks(rows, 1_000)) {
      const products: Prisma.ProductCreateManyInput[] = [];
      const plants: Prisma.ProductPlantCreateManyInput[] = [];
      const specs: Prisma.ProductSpecificationCreateManyInput[] = [];
      const barcodes: Prisma.ProductBarcodeCreateManyInput[] = [];
      for (const { rowNumber, normalized: n } of batch) {
        const productId = randomUUID();
        const plantId = randomUUID();
        products.push({
          id: productId,
          companyId: job.companyId,
          productCode: String(n.sku),
          description: String(n.name),
          uom: String(n.unit),
          category: String(n.category),
          brand: (n.brand as string | null) ?? null,
          hsnCode: (n.hsnCode as string | null) ?? null,
          taxPreference: n.taxable === false ? TaxPreference.NON_TAXABLE : TaxPreference.TAXABLE,
          gstRate: new Prisma.Decimal(Number(n.taxRate ?? 0)),
          purchasePrice: new Prisma.Decimal(Number(n.purchasePrice)),
          sellingPrice: new Prisma.Decimal(Number(n.sellingPrice)),
          isActive: n.isActive !== false,
          createdById: actor,
        });
        plants.push({ id: plantId, productId, shopId: String(n.shopId), openingStock: new Prisma.Decimal(0), minStockLevel: new Prisma.Decimal(Number(n.reorderLevel ?? 0)), isActive: true, createdById: actor });
        links.push({ rowNumber, entityType: 'Product', entityId: productId, operation: 'CREATED', reference: String(n.sku) });
        links.push({ rowNumber, entityType: 'ProductPlant', entityId: plantId, operation: 'CREATED' });
        let order = 0;
        if (n.description) {
          const id = randomUUID();
          specs.push({ id, productId, label: 'Description', value: String(n.description), sortOrder: order++ });
          links.push({ rowNumber, entityType: 'ProductSpecification', entityId: id, operation: 'CREATED' });
        }
        if (n.supplierId && n.supplierRef) {
          const id = randomUUID();
          specs.push({ id, productId, label: 'Preferred supplier', value: String(n.supplierRef), sortOrder: order++ });
          links.push({ rowNumber, entityType: 'ProductSpecification', entityId: id, operation: 'CREATED' });
        }
        if (n.barcode) {
          const id = randomUUID();
          barcodes.push({ id, productId, companyId: job.companyId, barcode: String(n.barcode), supplierId: (n.supplierId as string | null) ?? null, isPrimary: true });
          links.push({ rowNumber, entityType: 'ProductBarcode', entityId: id, operation: 'CREATED' });
        }
      }
      await tx.product.createMany({ data: products });
      await tx.productPlant.createMany({ data: plants });
      if (specs.length) await tx.productSpecification.createMany({ data: specs });
      if (barcodes.length) await tx.productBarcode.createMany({ data: barcodes });
      await tick(batch.length);
    }
    const created = await tx.product.count({ where: { id: { in: links.filter((l) => l.entityType === 'Product').map((l) => l.entityId) } } });
    if (created !== rows.length) throw new ImportCommitError('RECONCILIATION_FAILED', `Expected ${rows.length} products, found ${created}`);
    return { products: created, plants: rows.length, barcodes: links.filter((l) => l.entityType === 'ProductBarcode').length };
  }

  private async writeSuppliers({ tx, job, rows, links, tick }: CommitCtx) {
    const actor = job.confirmedBy ?? job.createdBy;
    for (const batch of chunks(rows, 1_000)) {
      const data: Prisma.SupplierCreateManyInput[] = batch.map(({ rowNumber, normalized: n }) => {
        const id = randomUUID();
        links.push({ rowNumber, entityType: 'Supplier', entityId: id, operation: 'CREATED', reference: String(n.code) });
        return {
          id,
          companyId: job.companyId,
          supplierCode: String(n.code),
          supplierName: String(n.name),
          contactPerson: (n.contactPerson as string | null) ?? null,
          email: (n.email as string | null) ?? null,
          phone: (n.phone as string | null) ?? null,
          street: (n.street as string | null) ?? null,
          city: (n.city as string | null) ?? null,
          state: (n.state as string | null) ?? null,
          postalCode: (n.postalCode as string | null) ?? null,
          country: (n.country as string | null) ?? null,
          taxId: (n.taxId as string | null) ?? null,
          paymentTerms: (n.paymentTerms as string | null) ?? null,
          createdById: actor,
        };
      });
      await tx.supplier.createMany({ data });
      await tick(batch.length);
    }
    return { suppliers: rows.length };
  }

  private async writeCustomers({ tx, job, rows, links, tick }: CommitCtx) {
    const actor = job.confirmedBy ?? job.createdBy;
    for (const batch of chunks(rows, 1_000)) {
      const data: Prisma.CustomerCreateManyInput[] = batch.map(({ rowNumber, normalized: n }) => {
        const id = randomUUID();
        links.push({ rowNumber, entityType: 'Customer', entityId: id, operation: 'CREATED', reference: String(n.code) });
        return {
          id,
          shopId: String(n.shopId),
          customerCode: String(n.code),
          customerName: String(n.name),
          email: (n.email as string | null) ?? null,
          phone: (n.phone as string | null) ?? null,
          street: (n.street as string | null) ?? null,
          city: (n.city as string | null) ?? null,
          state: (n.state as string | null) ?? null,
          postalCode: (n.postalCode as string | null) ?? null,
          country: (n.country as string | null) ?? null,
          shippingAddress: (n.shippingAddress as string | null) ?? null,
          taxId: (n.taxId as string | null) ?? null,
          creditLimit: n.creditLimit === null || n.creditLimit === undefined ? null : new Prisma.Decimal(Number(n.creditLimit)),
          paymentTerms: (n.paymentTerms as string | null) ?? null,
          createdById: actor,
        };
      });
      await tx.customer.createMany({ data });
      await tick(batch.length);
    }
    return { customers: rows.length };
  }

  /** Opening stock goes through the stock ledger as OPENING movements; quantities are never written directly. */
  private async writeOpeningStock({ tx, job, rows, links, tick }: CommitCtx) {
    const actor = job.confirmedBy ?? job.createdBy;
    const shopIds = [...new Set(rows.map((r) => String(r.normalized.shopId)))];
    const shops = await tx.shop.findMany({ where: { id: { in: shopIds } }, select: { id: true, costingMethod: true } });
    const method = new Map(shops.map((s) => [s.id, s.costingMethod]));
    const plants = await tx.productPlant.findMany({ where: { shopId: { in: shopIds }, productId: { in: rows.map((r) => String(r.normalized.productId)) } }, select: { productId: true, shopId: true } });
    const hasPlant = new Set(plants.map((p) => `${p.productId}:${p.shopId}`));
    let expectedValue = new Prisma.Decimal(0);
    let expectedQty = new Prisma.Decimal(0);
    const posted: { shopId: string; value: Prisma.Decimal | null }[] = [];
    for (const { rowNumber, normalized: n } of rows) {
      const productId = String(n.productId);
      const shopId = String(n.shopId);
      const qty = new Prisma.Decimal(Number(n.quantity));
      const unitCost = new Prisma.Decimal(Number(n.unitCost));
      if (!hasPlant.has(`${productId}:${shopId}`)) {
        const plant = await tx.productPlant.create({ data: { productId, shopId, storageLocationId: (n.storageLocationId as string | null) ?? null, openingStock: qty, isActive: true, createdById: actor }, select: { id: true } });
        hasPlant.add(`${productId}:${shopId}`);
        links.push({ rowNumber, entityType: 'ProductPlant', entityId: plant.id, operation: 'CREATED' });
      }
      const ref = `IMPORT-${shortId(job.id)}-R${rowNumber}`;
      const entry = await this.stock.postMovement(tx, {
        type: TransactionType.OPENING,
        ref,
        date: asDate(String(n.effectiveDate)),
        shopId,
        productId,
        inQty: qty,
        outQty: 0,
        unitRate: unitCost,
        remarks: 'Opening stock import',
        userId: actor,
        sourceType: 'IMPORT',
        sourceId: job.id,
        sourceLineId: String(rowNumber),
        idempotencyKey: ledgerKey(job.id, rowNumber),
      });
      await this.costing.recordInflow(tx, { shopId, productId, qty, unitCost, ledgerId: entry.id, method: method.get(shopId) ?? CostingMethod.AVERAGE });
      posted.push({ shopId, value: entry.value });
      links.push({ rowNumber, entityType: 'StockLedger', entityId: entry.id, operation: 'POSTED', reference: ref });
      expectedValue = expectedValue.add(qty.mul(unitCost).toDecimalPlaces(2));
      expectedQty = expectedQty.add(qty);
      await tick(1);
    }
    // Books active: stock added by an import is a stock adjustment (Dr Stock In Hand / Cr Stock Adjustment per
    // shop, at the stock ledger value), dated the day it is imported. Before activation it is part of the
    // opening position instead (the opening-balance tool proposes it from the stock value).
    if (posted.length) {
      await this.vouchers.post(tx, {
        shopId: posted[0].shopId,
        sourceType: 'DATA_IMPORT',
        sourceId: job.id,
        sourceEvent: 'OPENING_STOCK',
        reference: `IMPORT-${shortId(job.id)}`,
        description: `Opening stock import ${shortId(job.id)} (${posted.length} rows)`,
        createdById: actor,
        lines: importedStockLines(posted),
      });
    }
    // Reconcile: the ledger holds exactly what the file says, and each product's
    // on-hand quantity equals its opening quantity (opening stock is the first movement).
    const postedSum = await tx.stockLedger.aggregate({ where: { idempotencyKey: { startsWith: `import:${job.id}:` } }, _sum: { inQty: true, value: true }, _count: { _all: true } });
    const ledgerQty = postedSum._sum.inQty ?? new Prisma.Decimal(0);
    const ledgerValue = postedSum._sum.value ?? new Prisma.Decimal(0);
    if (postedSum._count._all !== rows.length || !ledgerQty.eq(expectedQty) || !ledgerValue.eq(expectedValue)) {
      throw new ImportCommitError('RECONCILIATION_FAILED', `Stock ledger does not match the file: ${postedSum._count._all} entries, quantity ${ledgerQty} (expected ${expectedQty}), value ${ledgerValue} (expected ${expectedValue})`);
    }
    const onHand = new Map<string, Prisma.Decimal>();
    for (const batch of chunks([...new Set(rows.map((r) => String(r.normalized.productId)))], 5_000)) {
      const summaries = await tx.stockSummary.findMany({ where: { productId: { in: batch }, shopId: { in: shopIds } }, select: { productId: true, shopId: true, currentStock: true } });
      summaries.forEach((s) => onHand.set(`${s.productId}:${s.shopId}`, s.currentStock));
    }
    for (const { normalized: n } of rows) {
      const actual = onHand.get(`${n.productId}:${n.shopId}`);
      if (!actual || !actual.eq(new Prisma.Decimal(Number(n.quantity)))) {
        throw new ImportCommitError('RECONCILIATION_FAILED', `On-hand quantity for ${n.sku} is ${actual ?? 0}, expected ${n.quantity}`);
      }
    }
    return { ledgerEntries: rows.length, quantity: ledgerQty.toString(), value: ledgerValue.toFixed(2), reconciled: true };
  }

  /** One balanced journal per row (the balance and Opening Balance Equity). */
  private async writeOpeningBalances({ tx, job, rows, links, tick }: CommitCtx) {
    const actor = job.confirmedBy ?? job.createdBy;
    const totals = new Map<string, { debit: Prisma.Decimal; credit: Prisma.Decimal }>();
    for (const { rowNumber, normalized: n } of rows) {
      const accountType = n.accountType as OpeningBalanceAccountType;
      const debit = new Prisma.Decimal(Number(n.debit ?? 0));
      const credit = new Prisma.Decimal(Number(n.credit ?? 0));
      const journalNumber = `OB-${shortId(job.id)}-${rowNumber}`;
      const journal = await this.ledger.post(tx, {
        companyId: job.companyId,
        shopId: String(n.shopId),
        journalNumber,
        entryDate: asDate(String(n.date)),
        currency: String(n.currency),
        memo: (n.memo as string | null) ?? `Opening balance import, row ${rowNumber}`,
        importJobId: job.id,
        sourceRowNumber: rowNumber,
        createdBy: actor,
        lines: OpeningBalanceLedgerService.withEquity({
          accountType,
          accountName: String(n.accountName),
          customerId: accountType === 'CUSTOMER_RECEIVABLE' ? String(n.partyId) : null,
          supplierId: accountType === 'SUPPLIER_PAYABLE' ? String(n.partyId) : null,
          debit,
          credit,
        }),
      });
      links.push({ rowNumber, entityType: 'OpeningBalanceJournal', entityId: journal.id, operation: 'POSTED', reference: journalNumber });
      const t = totals.get(accountType) ?? { debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(0) };
      totals.set(accountType, { debit: t.debit.add(debit), credit: t.credit.add(credit) });
      await tick(1);
    }
    // Reconcile: the journals balance, and per account type they hold exactly the file's amounts.
    const posted = await tx.openingBalanceLine.groupBy({ by: ['accountType'], where: { journal: { importJobId: job.id, reversalOfId: null } }, _sum: { debit: true, credit: true } });
    let allDebit = new Prisma.Decimal(0);
    let allCredit = new Prisma.Decimal(0);
    for (const row of posted) {
      const debit = row._sum.debit ?? new Prisma.Decimal(0);
      const credit = row._sum.credit ?? new Prisma.Decimal(0);
      allDebit = allDebit.add(debit);
      allCredit = allCredit.add(credit);
      if (row.accountType === 'OPENING_BALANCE_EQUITY') continue;
      const expected = totals.get(row.accountType);
      if (!expected || !expected.debit.eq(debit) || !expected.credit.eq(credit)) {
        throw new ImportCommitError('RECONCILIATION_FAILED', `Posted ${row.accountType} balances do not match the file`);
      }
    }
    if (!allDebit.eq(allCredit)) throw new ImportCommitError('RECONCILIATION_FAILED', `Journals do not balance: debit ${allDebit}, credit ${allCredit}`);
    return {
      journals: rows.length,
      totalDebit: allDebit.toFixed(2),
      totalCredit: allCredit.toFixed(2),
      byAccountType: Object.fromEntries([...totals].map(([k, v]) => [k, { debit: v.debit.toFixed(2), credit: v.credit.toFixed(2) }])),
      reconciled: true,
    };
  }
}
