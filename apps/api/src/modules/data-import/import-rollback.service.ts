import { Injectable, Logger } from '@nestjs/common';
import { AuditAction, CostingMethod, ImportDomain, ImportJob, ImportStatus, Prisma, TransactionType } from '@prisma/client';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { OpeningBalanceLedgerService } from '../opening-balances/opening-balance-ledger.service';
import { CostingService } from '../stock/costing.service';
import { StockService } from '../stock/stock.service';
import { chunks, type ImportJobOptions } from './import-context.service';
import { COMPLETED_STATUSES } from './import-state';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import { importedStockLines } from './import-stock-voucher';

type Db = Prisma.TransactionClient | PrismaService;

export type RollbackBlocker = { entityType: string; entityId: string; reference: string | null; reason: string };
export type RollbackEligibility = {
  eligible: boolean;
  reasons: string[];
  blockers: RollbackBlocker[];
  /** What a rollback would do, per record type. */
  plan: { entityType: string; action: 'remove' | 'reverse'; count: number }[];
};

export class RollbackBlockedError extends Error {
  constructor(readonly eligibility: RollbackEligibility) {
    super(eligibility.reasons[0] ?? 'The import cannot be rolled back');
  }
}

const MAX_BLOCKERS = 50;

/** Counts per id of rows in a model that reference the ids, for the dependency checks. */
async function referencing(db: Db, model: string, field: string, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const batch of chunks(ids, 5_000)) {
    const delegate = (db as unknown as Record<string, { groupBy: (args: unknown) => Promise<Record<string, unknown>[]> }>)[model];
    const rows = await delegate.groupBy({ by: [field], where: { [field]: { in: batch } }, _count: { _all: true } });
    for (const row of rows) out.set(String(row[field]), (row._count as { _all: number })._all);
  }
  return out;
}

const PRODUCT_DOCUMENTS: [model: string, label: string][] = [
  ['purchaseOrderItem', 'purchase orders'],
  ['goodsReceiptItem', 'goods receipts'],
  ['goodsIssueItem', 'goods issues'],
  ['goodsIssueReturnItem', 'goods issue returns'],
  ['salesOrderItem', 'sales orders'],
  ['salesQuotationItem', 'sales quotations'],
  ['stockTransferItem', 'stock transfers'],
  ['supplierBillItem', 'supplier bills'],
  ['customerReturnItem', 'customer returns'],
  ['supplierReturnItem', 'supplier returns'],
  ['damagedStock', 'damaged stock records'],
  ['stockCountItem', 'stock counts'],
  ['inventoryLot', 'inventory lots'],
  ['rfqItem', 'quote requests'],
  ['contractItem', 'contracts'],
  ['supplierQuotationItem', 'supplier quotations'],
];
const CUSTOMER_DOCUMENTS: [string, string][] = [
  ['salesOrderHeader', 'sales orders'],
  ['salesQuotationHeader', 'sales quotations'],
  ['invoiceHeader', 'invoices'],
  ['customerReturn', 'returns'],
  ['creditNote', 'credit notes'],
];
const SUPPLIER_DOCUMENTS: [string, string][] = [
  ['contractHeader', 'contracts'],
  ['supplierQuotationHeader', 'quotations'],
  ['supplierReturn', 'returns'],
  ['supplierBillHeader', 'supplier bills'],
  ['rfqSupplier', 'quote requests'],
];

/**
 * Reverses a completed import with compensating operations:
 * - master records it created are removed when nothing depends on them, and
 *   archived (deactivated) when only reversed history still points at them;
 * - opening stock is reversed with ADJUSTMENT out-movements on the stock ledger;
 * - opening balances are reversed with mirror-image journals.
 * Ledger history is never deleted. Anything that depends on the imported data
 * (an invoice for an imported customer, stock already sold) blocks the rollback.
 */
@Injectable()
export class ImportRollbackService {
  private readonly logger = new Logger(ImportRollbackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly costing: CostingService,
    private readonly ledger: OpeningBalanceLedgerService,
    private readonly audit: AuditService,
    private readonly vouchers: DocumentVoucherService,
  ) {}

  private async links(db: Db, jobId: string, entityType: string) {
    return db.importRecordLink.findMany({ where: { importJobId: jobId, entityType }, orderBy: { rowNumber: 'asc' } });
  }

  async eligibility(job: Pick<ImportJob, 'id' | 'domain' | 'status' | 'companyId'> & { rollback?: unknown }, db: Db = this.prisma): Promise<RollbackEligibility> {
    const reasons: string[] = [];
    if (job.rollback || job.status === ImportStatus.ROLLED_BACK) reasons.push('This import has already been rolled back');
    else if (job.status === ImportStatus.ROLLBACK_PENDING) reasons.push('A rollback of this import is already in progress');
    else if (!(COMPLETED_STATUSES as ImportStatus[]).includes(job.status)) reasons.push('Only a completed import can be rolled back');
    if (reasons.length) return { eligible: false, reasons, blockers: [], plan: [] };

    const blockers: RollbackBlocker[] = [];
    const plan: RollbackEligibility['plan'] = [];
    switch (job.domain) {
      case ImportDomain.PRODUCTS:
        await this.productBlockers(db, job.id, blockers, plan);
        break;
      case ImportDomain.SUPPLIERS:
        await this.partyBlockers(db, job.id, 'Supplier', 'supplierId', SUPPLIER_DOCUMENTS, blockers, plan);
        break;
      case ImportDomain.CUSTOMERS:
        await this.partyBlockers(db, job.id, 'Customer', 'customerId', CUSTOMER_DOCUMENTS, blockers, plan);
        break;
      case ImportDomain.OPENING_STOCK:
        await this.stockBlockers(db, job.id, blockers, plan);
        break;
      case ImportDomain.OPENING_BALANCES: {
        const journals = await this.links(db, job.id, 'OpeningBalanceJournal');
        const reversed = await db.openingBalanceJournal.count({ where: { reversalOfId: { in: journals.map((j) => j.entityId) } } });
        if (reversed) blockers.push({ entityType: 'OpeningBalanceJournal', entityId: journals[0].entityId, reference: null, reason: `${reversed} journal(s) are already reversed` });
        plan.push({ entityType: 'OpeningBalanceJournal', action: 'reverse', count: journals.length });
        break;
      }
    }
    if (blockers.length) reasons.push(`${blockers.length} imported record(s) are used by later transactions; reverse those first`);
    return { eligible: blockers.length === 0, reasons, blockers: blockers.slice(0, MAX_BLOCKERS), plan };
  }

  private async productBlockers(db: Db, jobId: string, blockers: RollbackBlocker[], plan: RollbackEligibility['plan']) {
    const products = await this.links(db, jobId, 'Product');
    const ids = products.map((p) => p.entityId);
    const ref = new Map(products.map((p) => [p.entityId, p.reference]));
    plan.push({ entityType: 'Product', action: 'remove', count: ids.length });
    for (const [model, label] of PRODUCT_DOCUMENTS) {
      for (const [id, count] of await referencing(db, model, 'productId', ids)) {
        blockers.push({ entityType: 'Product', entityId: id, reference: ref.get(id) ?? null, reason: `Used on ${count} ${label}` });
      }
    }
    // Stock movements other than imports and their reversals are real transactions.
    for (const batch of chunks(ids, 5_000)) {
      const moved = await db.stockLedger.groupBy({
        by: ['productId'],
        where: { productId: { in: batch }, OR: [{ idempotencyKey: null }, { NOT: { idempotencyKey: { startsWith: 'import' } } }] },
        _count: { _all: true },
      });
      moved.forEach((m) => blockers.push({ entityType: 'Product', entityId: m.productId, reference: ref.get(m.productId) ?? null, reason: `Has ${m._count._all} stock movement(s)` }));
      const stocked = await db.stockSummary.findMany({ where: { productId: { in: batch }, NOT: { currentStock: 0 } }, select: { productId: true, currentStock: true } });
      stocked.forEach((s) => blockers.push({ entityType: 'Product', entityId: s.productId, reference: ref.get(s.productId) ?? null, reason: `Has ${s.currentStock} in stock; roll back its opening stock import first` }));
    }
  }

  private async partyBlockers(db: Db, jobId: string, entityType: 'Supplier' | 'Customer', field: 'supplierId' | 'customerId', documents: [string, string][], blockers: RollbackBlocker[], plan: RollbackEligibility['plan']) {
    const parties = await this.links(db, jobId, entityType);
    const ids = parties.map((p) => p.entityId);
    const ref = new Map(parties.map((p) => [p.entityId, p.reference]));
    plan.push({ entityType, action: 'remove', count: ids.length });
    for (const [model, label] of documents) {
      for (const [id, count] of await referencing(db, model, field, ids)) {
        blockers.push({ entityType, entityId: id, reference: ref.get(id) ?? null, reason: `Used on ${count} ${label}` });
      }
    }
    if (entityType === 'Supplier') {
      // Barcodes another import (or a user) linked to these suppliers.
      for (const batch of chunks(ids, 5_000)) {
        const barcodes = await db.productBarcode.groupBy({ by: ['supplierId'], where: { supplierId: { in: batch } }, _count: { _all: true } });
        barcodes.forEach((b) => b.supplierId && blockers.push({ entityType, entityId: b.supplierId, reference: ref.get(b.supplierId) ?? null, reason: `Linked to ${b._count._all} product barcode(s)` }));
      }
    }
    // Opening balances still standing (not reversed) for these parties.
    for (const batch of chunks(ids, 5_000)) {
      const lines = await db.openingBalanceLine.findMany({
        where: { [field]: { in: batch }, journal: { reversalOfId: null, reversedBy: { is: null } } },
        select: { customerId: true, supplierId: true, journal: { select: { journalNumber: true } } },
      });
      for (const line of lines) {
        const id = (line.customerId ?? line.supplierId)!;
        blockers.push({ entityType, entityId: id, reference: ref.get(id) ?? null, reason: `Has opening balance ${line.journal.journalNumber}; roll back the opening balance import first` });
      }
    }
  }

  private async stockBlockers(db: Db, jobId: string, blockers: RollbackBlocker[], plan: RollbackEligibility['plan']) {
    const entries = await this.links(db, jobId, 'StockLedger');
    const ledger = await db.stockLedger.findMany({ where: { id: { in: entries.map((e) => e.entityId) } }, select: { id: true, shopId: true, productId: true, inQty: true, transactionRef: true } });
    plan.push({ entityType: 'StockLedger', action: 'reverse', count: ledger.length });
    const needed = new Map<string, { qty: Prisma.Decimal; ref: string }>();
    for (const row of ledger) {
      const key = `${row.productId}:${row.shopId}`;
      const prev = needed.get(key);
      needed.set(key, { qty: (prev?.qty ?? new Prisma.Decimal(0)).add(row.inQty), ref: row.transactionRef });
    }
    const productIds = [...new Set(ledger.map((l) => l.productId))];
    const balances = new Map<string, Prisma.Decimal>();
    for (const batch of chunks(productIds, 5_000)) {
      const sums = await db.stockLedger.groupBy({ by: ['productId', 'shopId'], where: { productId: { in: batch } }, _sum: { inQty: true, outQty: true } });
      sums.forEach((s) => balances.set(`${s.productId}:${s.shopId}`, (s._sum.inQty ?? new Prisma.Decimal(0)).sub(s._sum.outQty ?? new Prisma.Decimal(0))));
    }
    for (const [key, { qty, ref }] of needed) {
      const onHand = balances.get(key) ?? new Prisma.Decimal(0);
      if (onHand.lt(qty)) {
        blockers.push({ entityType: 'StockLedger', entityId: key.split(':')[0], reference: ref, reason: `Only ${onHand} of the ${qty} imported remain in stock; the rest has been issued or sold` });
      }
    }
  }

  /** Runs in the worker for a job in ROLLBACK_PENDING. */
  async execute(importJobId: string, actorId: string, reason: string): Promise<void> {
    const job = await this.prisma.importJob.findUnique({ where: { id: importJobId }, include: { rollback: true } });
    if (!job || job.status !== ImportStatus.ROLLBACK_PENDING) return;
    const options = (job.options ?? {}) as ImportJobOptions;
    const restore = (options.statusBeforeRollback as ImportStatus | undefined) ?? ImportStatus.COMPLETED;
    try {
      const summary = await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`import-commit:${job.id}`}, 0))`;
          const current = await tx.importJob.findUnique({ where: { id: job.id }, include: { rollback: true } });
          if (current?.status !== ImportStatus.ROLLBACK_PENDING || current.rollback) return null;
          const eligibility = await this.eligibility({ ...current, status: restore, rollback: null }, tx);
          if (!eligibility.eligible) throw new RollbackBlockedError(eligibility);
          const result = await this.reverse(tx, job, actorId);
          // Unique per import: a second rollback cannot be recorded.
          await tx.importRollback.create({ data: { importJobId: job.id, companyId: job.companyId, requestedBy: actorId, reason, summary: result as Prisma.InputJsonValue } });
          await tx.importJob.update({ where: { id: job.id }, data: { status: ImportStatus.ROLLED_BACK, stage: 'Rolled back', errorCode: null, errorMessage: null } });
          return result;
        },
        { timeout: 600_000, maxWait: 30_000 },
      );
      if (!summary) return;
      await this.audit.logRequired({
        companyId: job.companyId,
        userId: actorId,
        action: AuditAction.IMPORT_ROLLED_BACK,
        entityType: 'ImportJob',
        entityId: job.id,
        oldValues: { status: restore },
        newValues: { status: ImportStatus.ROLLED_BACK, domain: job.domain, checksum: job.fileChecksum, summary: summary as Prisma.InputJsonValue },
        reason,
        metadata: { rollbackOf: job.id },
      });
    } catch (err) {
      const blocked = err instanceof RollbackBlockedError;
      this.logger.warn(`Rollback of import ${job.id} failed: ${(err as Error).message}`);
      await this.prisma.importJob.updateMany({
        where: { id: job.id, status: ImportStatus.ROLLBACK_PENDING },
        data: { status: restore, stage: 'Rollback not applied', errorCode: blocked ? 'ROLLBACK_BLOCKED' : 'ROLLBACK_FAILED', errorMessage: (err as Error).message.slice(0, 1_000) },
      });
      await this.audit.log({ companyId: job.companyId, userId: actorId, action: AuditAction.IMPORT_FAILED, entityType: 'ImportJob', entityId: job.id, oldValues: { status: ImportStatus.ROLLBACK_PENDING }, newValues: { status: restore, stage: 'rollback', error: (err as Error).message.slice(0, 500), blockers: blocked ? ((err as RollbackBlockedError).eligibility.blockers as unknown as Prisma.InputJsonValue) : undefined }, reason });
    }
  }

  private async reverse(tx: Prisma.TransactionClient, job: ImportJob, actorId: string) {
    switch (job.domain) {
      case ImportDomain.PRODUCTS:
        return this.removeProducts(tx, job);
      case ImportDomain.SUPPLIERS:
        return this.removeParties(tx, job, 'Supplier');
      case ImportDomain.CUSTOMERS:
        return this.removeParties(tx, job, 'Customer');
      case ImportDomain.OPENING_STOCK:
        return this.reverseStock(tx, job, actorId);
      case ImportDomain.OPENING_BALANCES:
        return this.reverseBalances(tx, job, actorId);
    }
  }

  /** Deletes inside a savepoint; a foreign key from history (reversed ledger rows) turns it into an archive. */
  private async deleteOrArchive(tx: Prisma.TransactionClient, remove: () => Promise<unknown>, archive: () => Promise<unknown>): Promise<'removed' | 'archived'> {
    await tx.$executeRawUnsafe('SAVEPOINT sp_import_rollback');
    try {
      await remove();
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT sp_import_rollback');
      return 'removed';
    } catch (err) {
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_import_rollback');
      if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2003' || err.code === 'P2014')) {
        await archive();
        return 'archived';
      }
      const message = err instanceof Error ? err.message : '';
      if (/foreign key|violates|LEDGER_APPEND_ONLY/i.test(message)) {
        await archive();
        return 'archived';
      }
      throw err;
    }
  }

  private async markReversed(tx: Prisma.TransactionClient, jobId: string, entityType: string, entityIds: string[], reversal?: Map<string, string>) {
    const now = new Date();
    if (!reversal) {
      for (const batch of chunks(entityIds, 5_000)) await tx.importRecordLink.updateMany({ where: { importJobId: jobId, entityType, entityId: { in: batch } }, data: { reversedAt: now } });
      return;
    }
    for (const [entityId, reversalId] of reversal) {
      await tx.importRecordLink.updateMany({ where: { importJobId: jobId, entityType, entityId }, data: { reversedAt: now, reversalEntityId: reversalId } });
    }
  }

  private async removeProducts(tx: Prisma.TransactionClient, job: ImportJob) {
    const links = await tx.importRecordLink.findMany({ where: { importJobId: job.id } });
    const of = (type: string) => links.filter((l) => l.entityType === type).map((l) => l.entityId);
    const products = of('Product');
    let removed = 0;
    let archived = 0;
    await tx.productBarcode.deleteMany({ where: { id: { in: of('ProductBarcode') } } });
    await tx.productSpecification.deleteMany({ where: { id: { in: of('ProductSpecification') } } });
    for (const id of products) {
      const outcome = await this.deleteOrArchive(
        tx,
        async () => {
          await tx.productPlant.deleteMany({ where: { productId: id } });
          await tx.stockSummary.deleteMany({ where: { productId: id, currentStock: 0 } });
          await tx.product.delete({ where: { id } });
        },
        async () => {
          await tx.productPlant.updateMany({ where: { productId: id }, data: { isActive: false } });
          await tx.product.update({ where: { id }, data: { isActive: false } });
        },
      );
      if (outcome === 'removed') removed++;
      else archived++;
    }
    await this.markReversed(tx, job.id, 'Product', products);
    await this.markReversed(tx, job.id, 'ProductPlant', of('ProductPlant'));
    await this.markReversed(tx, job.id, 'ProductBarcode', of('ProductBarcode'));
    await this.markReversed(tx, job.id, 'ProductSpecification', of('ProductSpecification'));
    return { products: { removed, archived } };
  }

  private async removeParties(tx: Prisma.TransactionClient, job: ImportJob, entityType: 'Supplier' | 'Customer') {
    const ids = (await this.links(tx, job.id, entityType)).map((l) => l.entityId);
    let removed = 0;
    let archived = 0;
    for (const id of ids) {
      const outcome =
        entityType === 'Supplier'
          ? await this.deleteOrArchive(
              tx,
              () => tx.supplier.delete({ where: { id } }),
              () => tx.supplier.update({ where: { id }, data: { isActive: false, deletedAt: new Date() } }),
            )
          : await this.deleteOrArchive(
              tx,
              () => tx.customer.delete({ where: { id } }),
              () => tx.customer.update({ where: { id }, data: { isActive: false } }),
            );
      if (outcome === 'removed') removed++;
      else archived++;
    }
    await this.markReversed(tx, job.id, entityType, ids);
    return { [entityType === 'Supplier' ? 'suppliers' : 'customers']: { removed, archived } };
  }

  /** Compensating ADJUSTMENT out-movements, one per imported ledger entry. */
  private async reverseStock(tx: Prisma.TransactionClient, job: ImportJob, actorId: string) {
    const links = await this.links(tx, job.id, 'StockLedger');
    const entries = await tx.stockLedger.findMany({ where: { id: { in: links.map((l) => l.entityId) } } });
    const byId = new Map(entries.map((e) => [e.id, e]));
    const shops = await tx.shop.findMany({ where: { id: { in: [...new Set(entries.map((e) => e.shopId))] } }, select: { id: true, costingMethod: true } });
    const method = new Map(shops.map((s) => [s.id, s.costingMethod]));
    const reversal = new Map<string, string>();
    let qty = new Prisma.Decimal(0);
    let value = new Prisma.Decimal(0);
    for (const link of links) {
      const entry = byId.get(link.entityId);
      if (!entry) continue;
      const { unitCost } = await this.costing.recordOutflow(tx, { shopId: entry.shopId, productId: entry.productId, qty: entry.inQty, method: method.get(entry.shopId) ?? CostingMethod.AVERAGE });
      const posted = await this.stock.postMovement(tx, {
        type: TransactionType.ADJUSTMENT,
        ref: `${entry.transactionRef}-REV`,
        // Today in the shop's own calendar, the date the day's other movements carry.
        date: await shopToday(tx, entry.shopId),
        shopId: entry.shopId,
        productId: entry.productId,
        inQty: 0,
        outQty: entry.inQty,
        unitRate: entry.unitRate ?? unitCost,
        remarks: `Reversal of opening stock import ${entry.transactionRef}`,
        userId: actorId,
        sourceType: 'IMPORT_ROLLBACK',
        sourceId: job.id,
        sourceLineId: String(link.rowNumber),
        idempotencyKey: `import-reversal:${job.id}:${link.rowNumber}`,
      });
      reversal.set(entry.id, posted.id);
      qty = qty.add(entry.inQty);
      value = value.add(entry.value ?? 0);
    }
    await this.markReversed(tx, job.id, 'StockLedger', [], reversal);
    // Books active: undo the import's stock voucher (dated today); an import from before the books is undone
    // against the opening balance instead (Dr Stock Adjustment / Cr Stock In Hand).
    const imported = links.map((l) => byId.get(l.entityId)).filter((e): e is NonNullable<typeof e> => Boolean(e));
    if (imported.length) {
      await this.vouchers.reverseOrMirror(tx, {
        shopId: imported[0].shopId,
        sourceType: 'DATA_IMPORT',
        sourceId: job.id,
        originalEvent: 'OPENING_STOCK',
        event: 'ROLLBACK',
        description: `Rollback of opening stock import ${job.id.slice(0, 8)}`,
        createdById: actorId,
        lines: importedStockLines(imported),
      });
    }
    // The import's net effect on the ledger is now zero.
    const net = await tx.stockLedger.aggregate({ where: { OR: [{ idempotencyKey: { startsWith: `import:${job.id}:` } }, { idempotencyKey: { startsWith: `import-reversal:${job.id}:` } }] }, _sum: { inQty: true, outQty: true } });
    if (!(net._sum.inQty ?? new Prisma.Decimal(0)).eq(net._sum.outQty ?? new Prisma.Decimal(0))) {
      throw new Error('Stock reversal does not net to zero');
    }
    return { stockLedger: { reversed: reversal.size, quantity: qty.toString(), value: value.toFixed(2) } };
  }

  private async reverseBalances(tx: Prisma.TransactionClient, job: ImportJob, actorId: string) {
    const links = await this.links(tx, job.id, 'OpeningBalanceJournal');
    const reversal = new Map<string, string>();
    for (const link of links) {
      const reversed = await this.ledger.reverse(tx, { companyId: job.companyId, journalId: link.entityId, createdBy: actorId, memo: `Rollback of opening balance import, row ${link.rowNumber}` });
      reversal.set(link.entityId, reversed.id);
    }
    await this.markReversed(tx, job.id, 'OpeningBalanceJournal', [], reversal);
    const net = await tx.openingBalanceLine.aggregate({ where: { journal: { importJobId: job.id } }, _sum: { debit: true, credit: true } });
    return { openingBalanceJournals: { reversed: reversal.size, netDebit: (net._sum.debit ?? new Prisma.Decimal(0)).toFixed(2), netCredit: (net._sum.credit ?? new Prisma.Decimal(0)).toFixed(2) } };
  }
}
