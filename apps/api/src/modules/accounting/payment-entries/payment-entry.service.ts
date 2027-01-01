import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ApprovalService } from '../..//approvals/services/approval.service';

import {
  ApprovalStatus,
  ApprovalType,
  AuditAction,
  GlAccountType,
  InvoiceStatus,
  PaymentAllocationDocType,
  PaymentEntryStatus,
  PaymentEntryType,
  Prisma,
  SupplierBillStatus,
} from '@prisma/client';
import { baseCurrencyFor } from '../../../common/utils/base-currency';
import { assertBaseCurrencyBill, assertBaseCurrencyInvoice, baseCurrencyBillWhere, baseCurrencyInvoiceWhere } from '../posting/document-fx';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { assertSupplierBillAction } from '../../../common/state-machines/assert-action';
import { assertSupplierBillReversalTransition, assertSupplierBillTransition } from '../../../common/state-machines/assert-transition';
import { SupplierBillAction } from '../../../common/state-machines/document-actions';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { invoiceOpenBalance, supplierBillOpenBalance } from '../../../common/utils/invoice-balance';
import { roundMoney } from '../../../common/utils/money';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { AuditService } from '../../audit/audit.service';
import { emitInvoicePaid } from '../../invoices/invoice-paid.event';
import { DocumentNumberService } from '../../stock/document-number.service';
import { assertBooksActive, assertCanApprove } from '../core/books-guards';
import { toLedgerHttpError } from '../ledger/ledger-posting.service';
import { DocumentVoucherService } from '../posting/document-voucher.service';
import { advanceTds, assertAdvanceTdsUnused, assertTdsNotOnChallan } from '../../../common/tax/tds-deduction';
import type { CreatePaymentEntryDto, ListPaymentEntriesDto, PaymentAllocationDto } from './payment-entry.dto';
import { type AllocationRequest, checkAllocations, entryLines, partyTypeFor, settlementStatus } from './payment-entry-rules';

const ZERO = new Prisma.Decimal(0);
const dateOnly = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
const withAllocations = { allocations: { orderBy: { createdAt: 'asc' } } } satisfies Prisma.PaymentEntryInclude;
type EntryWithAllocations = Prisma.PaymentEntryGetPayload<{ include: typeof withAllocations }>;
type PaymentEntryRow = Prisma.PaymentEntryGetPayload<object>;

export type PaymentEntryView = Omit<EntryWithAllocations, 'amount' | 'allocations'> & {
  amount: string;
  /** What went through the cash or bank account: the amount less any TDS deducted. */
  paidOut: string;
  tdsSectionCode: string | null;
  allocated: string;
  unallocated: string;
  partyName: string;
  accountName: string;
  allocations: {
    id: string;
    documentType: PaymentAllocationDocType;
    documentId: string;
    documentNumber: string;
    amount: string;
    reversesAllocationId: string | null;
    reversed: boolean;
    reason: string | null;
    createdAt: Date;
  }[];
};

/**
 * Payment entries: money received from a customer or paid to a supplier. The
 * entry posts once (Cash/Bank against the party's Debtors or Creditors line);
 * allocating it to invoices or bills, now or later, settles them through the
 * legacy payment rows the rest of the app already reads, and moves nothing in
 * the ledger. Unallocated money is an advance. Unreconciling undoes one
 * allocation; an entry can be cancelled (its voucher reversed) once nothing is
 * allocated. At or above the payment approval threshold an entry waits for
 * someone else's approval before anything posts.
 */
@Injectable()
export class PaymentEntryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbers: DocumentNumberService,
    private readonly vouchers: DocumentVoucherService,
    private readonly outbox: OutboxService,
    /** S17: tells the approver (absent in hand-built unit tests). */
    @Optional() private readonly approvals?: ApprovalService,
  ) {}

  // ---------------------------------------------------------------- reads

  /**
   * The newest entries as a plain list (`take`, at most 200); with `page`, one page of every
   * match as `{ rows, pagination }`, searchable by number, reference, remarks and party name (`q`).
   */
  async list(companyId: string, query: ListPaymentEntriesDto): Promise<PaymentEntryView[] | { rows: PaymentEntryView[]; pagination: { page: number; limit: number; totalCount: number } }> {
    const base: Prisma.PaymentEntryWhereInput = { companyId, paymentType: query.paymentType, partyId: query.partyId, status: query.status };
    const orderBy: Prisma.PaymentEntryOrderByWithRelationInput[] = [{ postingDate: 'desc' }, { createdAt: 'desc' }];
    if (!query.page) return this.recent(companyId, query);
    const q = query.q?.trim();
    let where = base;
    if (query.unallocated === 'true') {
      // Left to allocate = amount less its allocations, on posted entries only (as the views show it).
      const open = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT pe.id FROM payment_entries pe
        LEFT JOIN payment_entry_allocations a ON a.payment_entry_id = pe.id
        WHERE pe.company_id = ${companyId}::uuid AND pe.status = 'SUBMITTED'
        GROUP BY pe.id, pe.amount
        HAVING pe.amount > COALESCE(SUM(a.amount), 0)`);
      where = { ...where, id: { in: open.map((r) => r.id) } };
    }
    if (q) {
      // Party names live on the customer or supplier, so matching parties are looked up first.
      const [customers, suppliers] = await Promise.all([
        this.prisma.customer.findMany({ where: { shop: { companyId }, customerName: { contains: q, mode: 'insensitive' } }, select: { id: true }, take: 500 }),
        this.prisma.supplier.findMany({ where: { companyId, supplierName: { contains: q, mode: 'insensitive' } }, select: { id: true }, take: 500 }),
      ]);
      const partyIds = [...customers, ...suppliers].map((p) => p.id);
      where = {
        ...where,
        OR: [
          { entryNumber: { contains: q, mode: 'insensitive' } },
          { reference: { contains: q, mode: 'insensitive' } },
          { remarks: { contains: q, mode: 'insensitive' } },
          ...(partyIds.length ? [{ partyId: { in: partyIds } }] : []),
        ],
      };
    }
    const limit = Math.min(query.limit ?? 50, 200);
    const [entries, totalCount] = await Promise.all([
      this.prisma.paymentEntry.findMany({ where, orderBy, skip: (query.page - 1) * limit, take: limit, include: withAllocations }),
      this.prisma.paymentEntry.count({ where }),
    ]);
    return { rows: await this.views(this.prisma, entries), pagination: { page: query.page, limit, totalCount } };
  }

  /** The newest entries matching the filters (`take`, at most 200). */
  private async recent(companyId: string, query: ListPaymentEntriesDto): Promise<PaymentEntryView[]> {
    const entries = await this.prisma.paymentEntry.findMany({
      where: { companyId, paymentType: query.paymentType, partyId: query.partyId, status: query.status },
      orderBy: [{ postingDate: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(query.take ?? 50, 200),
      include: withAllocations,
    });
    return this.views(this.prisma, entries);
  }

  async get(companyId: string, id: string): Promise<PaymentEntryView> {
    return this.view(this.prisma, companyId, id);
  }

  /** What a party has open: invoices or bills with something left to pay, and its entries with money left to allocate. */
  async outstanding(companyId: string, paymentType: PaymentEntryType, partyId: string) {
    const documents =
      paymentType === PaymentEntryType.RECEIVE
        ? (
            await this.prisma.invoiceHeader.findMany({
              // Payment entries are in the base currency: foreign-currency invoices are settled by receipts on them.
              where: { customerId: partyId, shop: { companyId }, status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID] }, ...baseCurrencyInvoiceWhere(await baseCurrencyFor(this.prisma, companyId)) },
              orderBy: [{ invoiceDate: 'asc' }, { createdAt: 'asc' }],
              select: { id: true, invoiceNumber: true, invoiceDate: true, dueDate: true, shopId: true, totalValue: true, paidValue: true, creditedValue: true },
            })
          ).map((i) => ({
            documentType: PaymentAllocationDocType.INVOICE,
            documentId: i.id,
            documentNumber: i.invoiceNumber,
            date: i.invoiceDate,
            dueDate: i.dueDate,
            shopId: i.shopId,
            total: i.totalValue.toFixed(2),
            open: invoiceOpenBalance(i).toFixed(2),
          }))
        : (
            await this.prisma.supplierBillHeader.findMany({
              // Payment entries are in the base currency: foreign-currency bills are settled by supplier payments on them.
              where: { supplierId: partyId, shop: { companyId }, status: { in: [SupplierBillStatus.ISSUED, SupplierBillStatus.PARTIALLY_PAID] }, ...baseCurrencyBillWhere(await baseCurrencyFor(this.prisma, companyId)) },
              orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }],
              select: { id: true, billNumber: true, billDate: true, dueDate: true, shopId: true, totalValue: true, paidValue: true, debitedValue: true, tdsAmount: true },
            })
          ).map((b) => ({
            documentType: PaymentAllocationDocType.SUPPLIER_BILL,
            documentId: b.id,
            documentNumber: b.billNumber,
            date: b.billDate,
            dueDate: b.dueDate,
            shopId: b.shopId,
            total: b.totalValue.toFixed(2),
            open: supplierBillOpenBalance(b).toFixed(2),
          }));
    const advances = (await this.recent(companyId, { paymentType, partyId, status: PaymentEntryStatus.SUBMITTED, take: 200 })).filter((e) => Number(e.unallocated) > 0);
    return { documents: documents.filter((d) => Number(d.open) > 0), advances };
  }

  // ---------------------------------------------------------------- writes

  async create(user: RequestUser, companyId: string, dto: CreatePaymentEntryDto): Promise<PaymentEntryView> {
    return this.run(async (tx) => this.view(tx, companyId, (await this.createInTx(tx, user, companyId, dto)).id));
  }

  /** Make (and, below the approval threshold, post and allocate) a payment entry inside the caller's transaction. */
  async createInTx(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, dto: CreatePaymentEntryDto): Promise<{ id: string; entryNumber: string; status: PaymentEntryStatus }> {
    const settings = await assertBooksActive(tx, companyId);
    const partyType = partyTypeFor(dto.paymentType);
    const party = await this.party(tx, companyId, dto.paymentType, dto.partyId);
    const shopId = dto.shopId ?? party.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('Choose the shop the money was received or paid at');
    const shop = await tx.shop.findFirst({ where: { id: shopId, companyId }, select: { id: true } });
    if (!shop) throw new BadRequestException('Shop not found in this company');
    assertShopScope(user, shopId);

    const amount = new Prisma.Decimal(dto.amount).toDecimalPlaces(2);
    const accountId = await this.moneyAccount(tx, companyId, shopId, dto.method, dto.accountId);
    const postingDate = dto.postingDate ? dateOnly(dto.postingDate) : await this.today(tx, companyId);
    const requested = checkAllocations(dto.paymentType, amount, dto.allocations ?? []);
    // Check the documents now, so a bad allocation fails before anything is saved (re-checked when applied).
    for (const r of requested) await this.loadDocument(tx, companyId, dto.paymentType, dto.partyId, r, user);
    // TDS on an advance to a supplier: asked for now, worked out when the entry posts.
    const tds = await this.tdsRequest(tx, companyId, dto, amount, requested);

    const threshold = settings.paymentApprovalThreshold;
    const needsApproval = Boolean(threshold && amount.gte(threshold));
    if (needsApproval) {
      if (!dto.approverId) throw new BadRequestException(`Payments of ${threshold!.toFixed(2)} or more need an approver`);
      await assertCanApprove(tx, companyId, dto.approverId, user.id);
    }

    const entry = await tx.paymentEntry.create({
      data: {
        companyId,
        shopId,
        entryNumber: await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'PE', date: postingDate }),
        paymentType: dto.paymentType,
        partyType,
        partyId: dto.partyId,
        postingDate,
        method: dto.method.trim(),
        accountId,
        amount,
        tdsSectionId: tds?.sectionId ?? null,
        tdsBase: tds?.base ?? ZERO,
        reference: dto.reference?.trim() || null,
        remarks: dto.remarks?.trim() || null,
        status: needsApproval ? PaymentEntryStatus.PENDING_APPROVAL : PaymentEntryStatus.SUBMITTED,
        requestedAllocations: needsApproval ? (requested.map((r) => ({ ...r, amount: r.amount.toFixed(2) })) as Prisma.InputJsonValue) : Prisma.DbNull,
        approverId: needsApproval ? dto.approverId : null,
        createdById: user.id,
        updatedById: user.id,
      },
    });

    if (needsApproval) {
      const approval = await tx.approvalRequest.create({
        data: {
          companyId,
          requestedBy: user.id,
          assignedTo: dto.approverId!,
          approvalType: ApprovalType.PAYMENT_ENTRY,
          referenceId: entry.id,
          documentNumber: entry.entryNumber,
          amount,
          description: `Payment entry ${entry.entryNumber}: ${dto.paymentType === PaymentEntryType.RECEIVE ? 'received from' : 'paid to'} ${party.name}`,
          status: ApprovalStatus.PENDING,
        },
      });
      await tx.paymentEntry.update({ where: { id: entry.id }, data: { approvalId: approval.id } });
      await this.approvals?.notifyRequested(tx, approval);
    } else {
      await this.postAndAllocate(tx, entry, party.name, requested, user.id, user);
    }
    await this.audit.logTenant(
      user,
      { action: AuditAction.CREATE, entityType: 'PAYMENT_ENTRY', entityId: entry.id, newValues: { entryNumber: entry.entryNumber, amount: amount.toFixed(2), status: entry.status } },
      tx,
    );
    return { id: entry.id, entryNumber: entry.entryNumber, status: entry.status };
  }

  /** Allocate (more of) a posted entry to invoices or bills: payment reconciliation. */
  async allocate(user: RequestUser, companyId: string, id: string, allocations: PaymentAllocationDto[]): Promise<PaymentEntryView> {
    return this.run(async (tx) => {
      const entry = await this.lockEntry(tx, companyId, id);
      if (entry.status !== PaymentEntryStatus.SUBMITTED) throw new ConflictException('Only a posted payment entry can be allocated');
      const requested = checkAllocations(entry.paymentType, await this.unallocated(tx, entry), allocations);
      for (const r of requested) await this.applyAllocation(tx, entry, r, await this.today(tx, companyId), user.id, user);
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'PAYMENT_ENTRY', entityId: id, newValues: { allocated: requested.map((r) => ({ documentId: r.documentId, amount: r.amount.toFixed(2) })) } }, tx);
      return this.view(tx, companyId, id);
    });
  }

  /** Undo one allocation: the invoice or bill is owed it again and the money is unallocated again. */
  async unreconcile(user: RequestUser, companyId: string, id: string, allocationId: string, reason: string): Promise<PaymentEntryView> {
    return this.run(async (tx) => {
      await this.lockEntry(tx, companyId, id);
      const allocation = await tx.paymentEntryAllocation.findFirst({ where: { id: allocationId, paymentEntryId: id }, include: { reversedBy: { select: { id: true } } } });
      if (!allocation) throw new NotFoundException('Allocation not found on this payment entry');
      if (allocation.amount.lte(0)) throw new BadRequestException('That row already undoes an allocation');
      if (allocation.reversedBy) throw new ConflictException('This allocation has already been unreconciled');
      const why = reason.trim();

      if (allocation.documentType === PaymentAllocationDocType.INVOICE) {
        const invoice = await tx.invoiceHeader.findUniqueOrThrow({ where: { id: allocation.documentId } });
        assertShopScope(user, invoice.shopId);
        if (invoice.status === InvoiceStatus.VOID) throw new BadRequestException('The invoice has been voided');
        const newPaid = roundMoney(invoice.paidValue.sub(allocation.amount));
        if (newPaid.lt(0)) throw new ConflictException('The invoice records less paid than this allocation; refresh and retry');
        const updated = await tx.invoiceHeader.updateMany({
          where: { id: invoice.id, paidValue: invoice.paidValue, creditedValue: invoice.creditedValue },
          data: { paidValue: newPaid, status: settlementStatus(invoice.totalValue, newPaid.add(invoice.creditedValue)), updatedById: user.id },
        });
        if (updated.count === 0) throw new ConflictException('The invoice changed meanwhile; refresh and retry');
        if (allocation.paymentReceiptId) {
          await tx.paymentReceipt.update({ where: { id: allocation.paymentReceiptId }, data: { reversedAt: new Date(), reversedById: user.id, reversalReason: why, updatedById: user.id } });
        }
      } else {
        const bill = await tx.supplierBillHeader.findUniqueOrThrow({ where: { id: allocation.documentId } });
        assertShopScope(user, bill.shopId);
        if (bill.status === SupplierBillStatus.VOID) throw new BadRequestException('The supplier bill has been voided');
        const newPaid = roundMoney(bill.paidValue.sub(allocation.amount));
        if (newPaid.lt(0)) throw new ConflictException('The bill records less paid than this allocation; refresh and retry');
        const status = settlementStatus(bill.totalValue.sub(bill.tdsAmount), newPaid.add(bill.debitedValue)) as SupplierBillStatus;
        if (status !== bill.status) assertSupplierBillReversalTransition(bill.status, status);
        const updated = await tx.supplierBillHeader.updateMany({
          where: { id: bill.id, paidValue: bill.paidValue, debitedValue: bill.debitedValue },
          data: { paidValue: newPaid, status, updatedById: user.id },
        });
        if (updated.count === 0) throw new ConflictException('The supplier bill changed meanwhile; refresh and retry');
        if (allocation.supplierPaymentId) {
          await tx.supplierPayment.update({ where: { id: allocation.supplierPaymentId }, data: { reversedAt: new Date(), reversedById: user.id, reversalReason: why, updatedById: user.id } });
        }
      }
      await tx.paymentEntryAllocation.create({
        data: {
          companyId,
          paymentEntryId: id,
          documentType: allocation.documentType,
          documentId: allocation.documentId,
          amount: allocation.amount.neg(),
          reversesAllocationId: allocation.id,
          paymentReceiptId: allocation.paymentReceiptId,
          supplierPaymentId: allocation.supplierPaymentId,
          reason: why,
          createdById: user.id,
        },
      });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'PAYMENT_ENTRY', entityId: id, newValues: { unreconciled: allocation.id, amount: allocation.amount.toFixed(2), reason: why } }, tx);
      return this.view(tx, companyId, id);
    });
  }

  /** Cancel a posted entry with nothing allocated: its voucher is reversed, dated today. */
  async cancel(user: RequestUser, companyId: string, id: string, reason: string): Promise<PaymentEntryView> {
    return this.run(async (tx) => {
      const entry = await this.lockEntry(tx, companyId, id);
      if (entry.status !== PaymentEntryStatus.SUBMITTED) throw new ConflictException('Only a posted payment entry can be cancelled');
      if (!(await this.unallocated(tx, entry)).eq(entry.amount)) throw new ConflictException('Unreconcile its allocations first');
      await assertAdvanceTdsUnused(tx, entry);
      await assertTdsNotOnChallan(tx, { paymentEntryId: entry.id }, `payment ${entry.entryNumber}`);
      const why = reason.trim();
      const tdsSection = entry.tdsSectionId && entry.tdsAmount.gt(0) ? await tx.tdsSection.findUnique({ where: { id: entry.tdsSectionId }, select: { accountId: true } }) : null;
      await this.vouchers.reverseOrMirror(tx, {
        shopId: entry.shopId,
        sourceType: 'PAYMENT_ENTRY',
        sourceId: entry.id,
        originalEvent: 'POST',
        event: 'CANCEL',
        reference: entry.entryNumber,
        description: `Cancellation of ${entry.entryNumber}: ${why}`,
        createdById: user.id,
        lines: entryLines({ ...entry, tdsAccountId: tdsSection?.accountId ?? null }),
      });
      const moved = await tx.paymentEntry.updateMany({
        where: { id, status: PaymentEntryStatus.SUBMITTED },
        data: { status: PaymentEntryStatus.CANCELLED, cancelReason: why, cancelledAt: new Date(), cancelledById: user.id, updatedById: user.id },
      });
      if (moved.count !== 1) throw new ConflictException('The payment entry changed meanwhile; refresh and retry');
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'PAYMENT_ENTRY', entityId: id, newValues: { status: 'CANCELLED', reason: why } }, tx);
      return this.view(tx, companyId, id);
    });
  }

  /** Called by the approvals inbox (PaymentEntryApprovalHandler) inside the decision's transaction. */
  async approveInTx(tx: Prisma.TransactionClient, companyId: string, entryId: string, approverId: string, approvalId: string): Promise<void> {
    const entry = await this.lockEntry(tx, companyId, entryId);
    if (entry.status !== PaymentEntryStatus.PENDING_APPROVAL) throw new ConflictException('The payment entry is no longer waiting for approval');
    // Only the request raised when the entry was submitted decides it, never one made up to point at it.
    if (entry.approvalId !== approvalId) throw new ConflictException('This approval request is not the one the payment entry is waiting on');
    if (entry.createdById === approverId) throw new BadRequestException('A payment entry must be approved by someone other than who made it');
    // The approver must still hold accounting:approve when deciding, not only when chosen.
    await assertCanApprove(tx, companyId, approverId, entry.createdById ?? '');
    const party = await this.party(tx, companyId, entry.paymentType, entry.partyId);
    const requested = checkAllocations(entry.paymentType, entry.amount, (entry.requestedAllocations as AllocationRequest[] | null) ?? []);
    try {
      await this.postAndAllocate(tx, entry, party.name, requested, approverId, null);
    } catch (error) {
      throw toLedgerHttpError(error);
    }
    const moved = await tx.paymentEntry.updateMany({
      where: { id: entryId, status: PaymentEntryStatus.PENDING_APPROVAL },
      data: { status: PaymentEntryStatus.SUBMITTED, updatedById: approverId },
    });
    if (moved.count !== 1) throw new ConflictException('The payment entry changed meanwhile; refresh and retry');
  }

  async rejectInTx(tx: Prisma.TransactionClient, companyId: string, entryId: string, approverId: string, approvalId: string, reason: string): Promise<void> {
    const moved = await tx.paymentEntry.updateMany({
      where: { id: entryId, companyId, status: PaymentEntryStatus.PENDING_APPROVAL, approvalId },
      data: { status: PaymentEntryStatus.REJECTED, rejectionReason: reason, updatedById: approverId },
    });
    if (moved.count !== 1) throw new ConflictException('The payment entry is no longer waiting for approval');
  }

  // ---------------------------------------------------------------- internals

  /** Post the entry's voucher, then apply the allocations asked for, dated with the entry. */
  private async postAndAllocate(
    tx: Prisma.TransactionClient,
    entry: PaymentEntryRow,
    partyName: string,
    requested: ReturnType<typeof checkAllocations>,
    actorId: string,
    user: RequestUser | null,
  ): Promise<void> {
    // TDS on an advance: worked out now, with the supplier's other bills and advances this year, before the voucher.
    let posting: PaymentEntryRow = entry;
    let tdsAccountId: string | null = null;
    if (entry.paymentType === PaymentEntryType.PAY && entry.tdsSectionId && entry.tdsBase.gt(0)) {
      const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: entry.partyId }, select: { id: true, vatNumber: true, taxId: true, tdsSectionId: true } });
      const tds = await advanceTds(tx, { companyId: entry.companyId, supplier, sectionId: entry.tdsSectionId, explicit: false, date: entry.postingDate, base: entry.tdsBase, entryId: entry.id });
      posting = tds
        ? await tx.paymentEntry.update({
            where: { id: entry.id },
            // Never more than the payment: the bank cannot pay out less than nothing.
            data: { tdsRate: tds.rate, tdsAmount: Prisma.Decimal.min(tds.amount, entry.amount), tdsCertificateId: tds.certificateId },
          })
        : // The section was switched off meanwhile: nothing is deducted, nor counted towards the year.
          await tx.paymentEntry.update({ where: { id: entry.id }, data: { tdsSectionId: null, tdsBase: ZERO } });
      tdsAccountId = tds?.accountId ?? null;
    }
    const posted = await this.vouchers.post(tx, {
      shopId: entry.shopId,
      sourceType: 'PAYMENT_ENTRY',
      sourceId: entry.id,
      sourceEvent: 'POST',
      postingDate: entry.postingDate,
      reference: entry.entryNumber,
      description: `${entry.entryNumber}: ${entry.paymentType === PaymentEntryType.RECEIVE ? 'received from' : 'paid to'} ${partyName}`,
      createdById: actorId,
      lines: entryLines({ ...posting, tdsAccountId }),
    });
    if (!posted) throw new ConflictException('Activate the books first');
    await tx.paymentEntry.update({ where: { id: entry.id }, data: { voucherId: posted.voucherId } });
    for (const r of requested) await this.applyAllocation(tx, entry, r, entry.postingDate, actorId, user);
  }

  /** Settle one invoice or bill from the entry: its paid tally, the legacy payment row, and the allocation. */
  private async applyAllocation(
    tx: Prisma.TransactionClient,
    entry: PaymentEntryRow,
    r: { documentType: PaymentAllocationDocType; documentId: string; amount: Prisma.Decimal },
    date: Date,
    actorId: string,
    user: RequestUser | null,
  ): Promise<void> {
    const doc = await this.loadDocument(tx, entry.companyId, entry.paymentType, entry.partyId, r, user);
    const base = { companyId: entry.companyId, paymentEntryId: entry.id, documentType: r.documentType, documentId: r.documentId, amount: r.amount, createdById: actorId };

    if (doc.kind === 'invoice') {
      const invoice = doc.row;
      const newPaid = roundMoney(invoice.paidValue.add(r.amount));
      const status = settlementStatus(invoice.totalValue, newPaid.add(invoice.creditedValue));
      const updated = await tx.invoiceHeader.updateMany({
        where: { id: invoice.id, paidValue: invoice.paidValue, creditedValue: invoice.creditedValue },
        data: { paidValue: newPaid, status, updatedById: actorId },
      });
      if (updated.count === 0) throw new ConflictException(`Invoice ${invoice.invoiceNumber} changed meanwhile; refresh and retry`);
      if (status === InvoiceStatus.PAID) await emitInvoicePaid(this.outbox, tx, { ...invoice, paidValue: newPaid });
      const receipt = await tx.paymentReceipt.create({
        data: {
          receiptNumber: await this.numbers.nextConfiguredNumber(tx, { shopId: invoice.shopId, docType: 'RCPT', date }),
          receiptDate: date,
          invoiceId: invoice.id,
          shopId: invoice.shopId,
          amount: r.amount,
          currency: invoice.currency,
          fxRateUsed: invoice.fxRateUsed,
          method: entry.method,
          reference: entry.entryNumber,
          remarks: entry.remarks,
          paymentEntryId: entry.id,
          createdById: actorId,
        },
      });
      await tx.paymentEntryAllocation.create({ data: { ...base, paymentReceiptId: receipt.id } });
      return;
    }

    const bill = doc.row;
    const newPaid = roundMoney(bill.paidValue.add(r.amount));
    const status = settlementStatus(bill.totalValue.sub(bill.tdsAmount), newPaid.add(bill.debitedValue)) as SupplierBillStatus;
    if (status !== bill.status) assertSupplierBillTransition(bill.status, status);
    const updated = await tx.supplierBillHeader.updateMany({
      where: { id: bill.id, paidValue: bill.paidValue, debitedValue: bill.debitedValue },
      data: { paidValue: newPaid, status, updatedById: actorId },
    });
    if (updated.count === 0) throw new ConflictException(`Supplier bill ${bill.billNumber} changed meanwhile; refresh and retry`);
    const payment = await tx.supplierPayment.create({
      data: {
        paymentNumber: await this.numbers.nextConfiguredNumber(tx, { shopId: bill.shopId, docType: 'SPAY', date }),
        paymentDate: date,
        supplierBillId: bill.id,
        shopId: bill.shopId,
        amount: r.amount,
        method: entry.method,
        reference: entry.entryNumber,
        remarks: entry.remarks,
        paymentEntryId: entry.id,
        createdById: actorId,
      },
    });
    await tx.paymentEntryAllocation.create({ data: { ...base, supplierPaymentId: payment.id } });
  }

  /** The invoice or bill an allocation names: the party's, open, and with enough left to pay. */
  private async loadDocument(
    tx: Prisma.TransactionClient,
    companyId: string,
    paymentType: PaymentEntryType,
    partyId: string,
    r: { documentType: PaymentAllocationDocType; documentId: string; amount: Prisma.Decimal },
    user: RequestUser | null,
  ) {
    if (paymentType === PaymentEntryType.RECEIVE) {
      const row = await tx.invoiceHeader.findFirst({ where: { id: r.documentId, shop: { companyId } } });
      if (!row) throw new NotFoundException('Invoice not found');
      if (row.customerId !== partyId) throw new BadRequestException(`Invoice ${row.invoiceNumber} is another customer's`);
      if (user) assertShopScope(user, row.shopId);
      if (row.status === InvoiceStatus.VOID || row.status === InvoiceStatus.DRAFT) throw new BadRequestException(`Invoice ${row.invoiceNumber} is ${row.status.toLowerCase()}`);
      await assertBaseCurrencyInvoice(tx, row, 'A payment entry');
      const open = invoiceOpenBalance(row);
      if (r.amount.gt(open)) throw new BadRequestException(`Invoice ${row.invoiceNumber} has ${open.toFixed(2)} left to pay`);
      return { kind: 'invoice' as const, row };
    }
    const row = await tx.supplierBillHeader.findFirst({ where: { id: r.documentId, shop: { companyId } } });
    if (!row) throw new NotFoundException('Supplier bill not found');
    if (row.supplierId !== partyId) throw new BadRequestException(`Bill ${row.billNumber} is another supplier's`);
    if (user) assertShopScope(user, row.shopId);
    if (row.status === SupplierBillStatus.VOID) throw new BadRequestException(`Bill ${row.billNumber} is void`);
    assertSupplierBillAction(row.status, SupplierBillAction.RECORD_PAYMENT);
    await assertBaseCurrencyBill(tx, row, 'A payment entry');
    const open = supplierBillOpenBalance(row);
    if (r.amount.gt(open)) throw new BadRequestException(`Bill ${row.billNumber} has ${open.toFixed(2)} left to pay`);
    return { kind: 'bill' as const, row };
  }

  /**
   * The TDS an entry asks for: only on a payment to a supplier, under the section given (else the supplier's), on
   * `tdsBase` if given, else its part not allocated to bills (an advance; what is allocated settles bills that
   * deducted their own TDS). None when skipped, without a section, or on nothing.
   */
  private async tdsRequest(
    tx: Prisma.TransactionClient,
    companyId: string,
    dto: CreatePaymentEntryDto,
    amount: Prisma.Decimal,
    requested: { amount: Prisma.Decimal }[],
  ): Promise<{ sectionId: string; base: Prisma.Decimal } | null> {
    if (dto.paymentType !== PaymentEntryType.PAY) {
      if (dto.tdsSectionId || dto.tdsBase !== undefined) throw new BadRequestException('TDS is deducted on payments to suppliers');
      return null;
    }
    if (dto.skipTds) return null;
    const supplier = await tx.supplier.findFirst({ where: { id: dto.partyId, companyId }, select: { tdsSectionId: true } });
    const sectionId = dto.tdsSectionId ?? supplier?.tdsSectionId ?? null;
    if (!sectionId) return null;
    const section = await tx.tdsSection.findFirst({ where: { id: sectionId, companyId }, select: { code: true, isActive: true } });
    if (!section) throw new BadRequestException('TDS section not found');
    if (!section.isActive) {
      if (dto.tdsSectionId) throw new BadRequestException(`TDS section ${section.code} is switched off`);
      return null;
    }
    const advance = requested.reduce((left, r) => left.sub(r.amount), amount);
    const base = dto.tdsBase === undefined ? advance : new Prisma.Decimal(dto.tdsBase).toDecimalPlaces(2);
    if (base.gt(advance)) throw new BadRequestException(`TDS on a payment is on its advance: at most the ${advance.toFixed(2)} not allocated to bills`);
    return base.gt(0) ? { sectionId, base } : null;
  }

  /** The customer or supplier, in this company. */
  private async party(tx: Prisma.TransactionClient, companyId: string, paymentType: PaymentEntryType, partyId: string): Promise<{ name: string; shopId: string | null }> {
    if (paymentType === PaymentEntryType.RECEIVE) {
      const customer = await tx.customer.findFirst({ where: { id: partyId, shop: { companyId } }, select: { customerName: true, shopId: true } });
      if (!customer) throw new NotFoundException('Customer not found in this company');
      return { name: customer.customerName, shopId: customer.shopId };
    }
    const supplier = await tx.supplier.findFirst({ where: { id: partyId, companyId }, select: { supplierName: true } });
    if (!supplier) throw new NotFoundException('Supplier not found in this company');
    return { name: supplier.supplierName, shopId: null };
  }

  /** The cash or bank account the money went through: the one named (an active cash/bank account), or the default for the method. */
  private async moneyAccount(tx: Prisma.TransactionClient, companyId: string, shopId: string, method: string, accountId?: string): Promise<string> {
    if (accountId) {
      const account = await tx.glAccount.findFirst({
        where: { id: accountId, companyId, isGroup: false, isActive: true, isFrozen: false, accountType: { in: [GlAccountType.CASH, GlAccountType.BANK] } },
        select: { id: true },
      });
      if (!account) throw new BadRequestException('Choose an active cash or bank account');
      return account.id;
    }
    const fallback = await this.vouchers.cashOrBankAccount(tx, shopId, method);
    if (fallback?.accountId) return fallback.accountId;
    const cash = await tx.glAccount.findFirst({ where: { companyId, templateKey: fallback?.key ?? 'cash' }, select: { id: true } });
    if (!cash) throw new BadRequestException('The chart has no Cash account');
    return cash.id;
  }

  /** The entry, row-locked for the rest of the transaction so allocations cannot race. */
  private async lockEntry(tx: Prisma.TransactionClient, companyId: string, id: string): Promise<PaymentEntryRow> {
    await tx.$queryRaw`SELECT id FROM payment_entries WHERE id = ${id}::uuid FOR UPDATE`;
    const entry = await tx.paymentEntry.findFirst({ where: { id, companyId } });
    if (!entry) throw new NotFoundException('Payment entry not found');
    return entry;
  }

  private async unallocated(tx: Prisma.TransactionClient, entry: PaymentEntryRow): Promise<Prisma.Decimal> {
    const sum = await tx.paymentEntryAllocation.aggregate({ where: { paymentEntryId: entry.id }, _sum: { amount: true } });
    return entry.amount.sub(sum._sum.amount ?? ZERO);
  }

  private async view(db: Prisma.TransactionClient | PrismaService, companyId: string, id: string): Promise<PaymentEntryView> {
    const entry = await db.paymentEntry.findFirst({ where: { id, companyId }, include: withAllocations });
    if (!entry) throw new NotFoundException('Payment entry not found');
    return (await this.views(db, [entry]))[0];
  }

  /** Entries with party and account names, document numbers, and what is allocated and left. */
  private async views(db: Prisma.TransactionClient | PrismaService, entries: EntryWithAllocations[]): Promise<PaymentEntryView[]> {
    const ids = (pick: (e: EntryWithAllocations) => string[]) => [...new Set(entries.flatMap(pick))];
    const customerIds = ids((e) => (e.paymentType === PaymentEntryType.RECEIVE ? [e.partyId] : []));
    const supplierIds = ids((e) => (e.paymentType === PaymentEntryType.PAY ? [e.partyId] : []));
    // A waiting entry has nothing allocated yet: what it asks to be set against is what an approval would do.
    const asked = (e: Pick<PaymentEntryRow, 'status' | 'requestedAllocations'>) => (e.status === PaymentEntryStatus.PENDING_APPROVAL ? ((e.requestedAllocations as AllocationRequest[] | null) ?? []) : []);
    const documentIds = (type: PaymentAllocationDocType) => ids((e) => [...e.allocations, ...asked(e)].filter((a) => a.documentType === type).map((a) => a.documentId));
    const invoiceIds = documentIds(PaymentAllocationDocType.INVOICE);
    const billIds = documentIds(PaymentAllocationDocType.SUPPLIER_BILL);
    const sectionIds = ids((e) => (e.tdsSectionId ? [e.tdsSectionId] : []));
    const [customers, suppliers, accounts, invoices, bills, sections] = await Promise.all([
      customerIds.length ? db.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, customerName: true } }) : [],
      supplierIds.length ? db.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, supplierName: true } }) : [],
      db.glAccount.findMany({ where: { id: { in: ids((e) => [e.accountId]) } }, select: { id: true, name: true } }),
      invoiceIds.length ? db.invoiceHeader.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, invoiceNumber: true } }) : [],
      billIds.length ? db.supplierBillHeader.findMany({ where: { id: { in: billIds } }, select: { id: true, billNumber: true } }) : [],
      sectionIds.length ? db.tdsSection.findMany({ where: { id: { in: sectionIds } }, select: { id: true, code: true } }) : [],
    ]);
    const sectionCodes = new Map(sections.map((s) => [s.id, s.code]));
    const names = new Map<string, string>([...customers.map((c) => [c.id, c.customerName] as const), ...suppliers.map((s) => [s.id, s.supplierName] as const)]);
    const accountNames = new Map(accounts.map((a) => [a.id, a.name]));
    const numbers = new Map<string, string>([...invoices.map((i) => [i.id, i.invoiceNumber] as const), ...bills.map((b) => [b.id, b.billNumber] as const)]);

    return entries.map(({ allocations, amount, ...entry }) => {
      const reversed = new Set(allocations.map((a) => a.reversesAllocationId).filter((v): v is string => Boolean(v)));
      const allocated = allocations.reduce((s, a) => s.add(a.amount), ZERO);
      return {
        ...entry,
        // With each document's number, so that the approver can be shown what the money is for.
        requestedAllocations:
          entry.status === PaymentEntryStatus.PENDING_APPROVAL
            ? asked(entry).map((r) => ({ documentType: r.documentType, documentId: r.documentId, amount: String(r.amount), documentNumber: numbers.get(r.documentId) ?? '' }))
            : entry.requestedAllocations,
        amount: amount.toFixed(2),
        paidOut: amount.sub(entry.tdsAmount).toFixed(2),
        tdsSectionCode: entry.tdsSectionId ? (sectionCodes.get(entry.tdsSectionId) ?? null) : null,
        allocated: allocated.toFixed(2),
        unallocated: entry.status === PaymentEntryStatus.SUBMITTED ? amount.sub(allocated).toFixed(2) : '0.00',
        partyName: names.get(entry.partyId) ?? 'Unknown',
        accountName: accountNames.get(entry.accountId) ?? '',
        allocations: allocations.map((a) => ({
          id: a.id,
          documentType: a.documentType,
          documentId: a.documentId,
          documentNumber: numbers.get(a.documentId) ?? '',
          amount: a.amount.toFixed(2),
          reversesAllocationId: a.reversesAllocationId,
          reversed: reversed.has(a.id),
          reason: a.reason,
          createdAt: a.createdAt,
        })),
      };
    });
  }

  private async today(tx: Prisma.TransactionClient, companyId: string): Promise<Date> {
    const regional = await tx.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }

  /** Run in a transaction, turning ledger trigger errors into HTTP errors. */
  private async run<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work, { timeout: 30_000, maxWait: 10_000 });
    } catch (error) {
      throw toLedgerHttpError(error);
    }
  }
}
