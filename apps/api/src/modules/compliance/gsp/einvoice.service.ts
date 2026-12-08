import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, CreditNoteStatus, EinvoiceDocumentType, EinvoiceStatus, InvoiceKind, InvoiceStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { clampTake } from '../../../common/utils/pagination';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { InvoicesService } from '../../invoices/invoices.service';
import { isExport } from '../../../common/utils/gst-invoice-type';
import { isValidGstin } from '../../../common/utils/gstin';
import { toBase } from '../../accounting/fx/exchange-rates';
import { documentRate } from '../../accounting/posting/document-fx';
import { salesOrderLine, storedLine } from '../gst/gst-registers';
import { buildEinvoicePayload, type EinvoiceLine, type EinvoiceSource } from './einvoice-payload';
import { EinvoiceRequestService } from '../../accounting/posting/einvoice-request.service';
import { GspError, type IrnCancelReason, type IrnResult } from './gst-portal.provider';
import { GstPortalService } from './gst-portal.service';

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const DAY_MS = 24 * 60 * 60 * 1000;
/** A request still pending after this long may be asked for again (its job may have been lost). */
export const STALE_PENDING_MS = 10 * 60 * 1000;

export type EinvoiceOutcome = 'generated' | 'failed' | 'skipped' | 'withdrawn';

const summarySelect = {
  id: true,
  registrationId: true,
  documentType: true,
  documentId: true,
  documentNumber: true,
  status: true,
  provider: true,
  irn: true,
  ackNumber: true,
  ackDate: true,
  errorCode: true,
  errorMessage: true,
  requests: true,
  requestedAt: true,
  generatedAt: true,
  cancelledAt: true,
  cancelReason: true,
  cancelRemark: true,
  updatedAt: true,
  registration: { select: { gstin: true } },
} as const;

const sellerSelect = { id: true, companyId: true, gstin: true, legalName: true, tradeName: true, address: true, location: true, pincode: true, gspProvider: true, gspUsername: true } as const;
type Seller = Prisma.GstRegistrationGetPayload<{ select: typeof sellerSelect }>;

const productSelect = { select: { hsnCode: true, description: true } } as const;
const customerSelect = { select: { customerName: true, taxId: true, street: true, city: true, postalCode: true } } as const;
const lineSelect = {
  hsnCode: true,
  description: true,
  quantity: true,
  uom: true,
  discountAmount: true,
  gstRate: true,
  taxableValue: true,
  cgstAmount: true,
  sgstAmount: true,
  igstAmount: true,
  cessRate: true,
  cessAmount: true,
  product: productSelect,
} as const;

type StoredLine = Prisma.InvoiceItemGetPayload<{ select: typeof lineSelect }>;
const fromStored = (l: StoredLine): EinvoiceLine => ({ ...storedLine({ ...l, taxable: l.taxableValue }), discount: D(l.discountAmount), cessRate: D(l.cessRate) });

/**
 * E-invoices (accounting roadmap slice 4.5a). A B2B invoice, debit note or credit note issued under a GSTIN with
 * e-invoicing on is asked for in its own transaction (EinvoiceRequestService); the worker then builds the e-invoice,
 * signs in to the provider and registers it, keeping the IRN, acknowledgement, signed invoice and QR code. What the
 * document lacks, or what the portal refuses, leaves it FAILED with the reason until someone fixes it and asks again;
 * the portal or network being unavailable is retried. An IRN can be cancelled within 24 hours.
 */
@Injectable()
export class EinvoiceService {
  private readonly logger = new Logger(EinvoiceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly portal: GstPortalService,
    private readonly requests: EinvoiceRequestService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
  ) {}

  list(companyId: string, query: { status?: EinvoiceStatus; registrationId?: string; documentType?: EinvoiceDocumentType; take?: number }) {
    return this.prisma.einvoiceDocument.findMany({
      where: { companyId, status: query.status, registrationId: query.registrationId, documentType: query.documentType },
      orderBy: { requestedAt: 'desc' },
      take: clampTake(query.take),
      select: summarySelect,
    });
  }

  async get(companyId: string, id: string) {
    const row = await this.prisma.einvoiceDocument.findFirst({ where: { id, companyId }, select: { ...summarySelect, signedQrCode: true } });
    if (!row) throw new NotFoundException('E-invoice not found');
    return row;
  }

  /** A document's e-invoice, or null. */
  forDocument(companyId: string, documentType: EinvoiceDocumentType, documentId: string) {
    return this.prisma.einvoiceDocument.findFirst({ where: { companyId, documentType, documentId }, select: { ...summarySelect, signedQrCode: true } });
  }

  /**
   * Asks for a document's e-invoice: one it never had (e-invoicing was switched on after it was issued), a failed one
   * again once the cause is fixed, or one whose request seems lost.
   */
  async generate(user: RequestUser, companyId: string, dto: { documentType: EinvoiceDocumentType; documentId: string }) {
    assertShopScope(user, await this.documentShop(companyId, dto.documentType, dto.documentId));
    const existing = await this.prisma.einvoiceDocument.findUnique({
      where: { documentType_documentId: { documentType: dto.documentType, documentId: dto.documentId } },
      select: { status: true, irn: true, requestedAt: true },
    });
    if (existing?.status === EinvoiceStatus.GENERATED) throw new ConflictException(`It already has an IRN (${existing.irn})`);
    if (existing?.status === EinvoiceStatus.CANCELLED) {
      throw new BadRequestException('Its e-invoice was cancelled, and the portal does not register a cancelled document number again; issue a new document');
    }
    if (existing?.status === EinvoiceStatus.PENDING && Date.now() - existing.requestedAt.getTime() < STALE_PENDING_MS) {
      throw new ConflictException('Its e-invoice is being generated; check again in a minute');
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const eligible = await this.requests.eligibility(tx, dto.documentType, dto.documentId);
      if (!eligible.ok) throw new BadRequestException(eligible.reason);
      return this.requests.requestInTx(tx, { ...dto, userId: user.id });
    });
    if (!row) throw new ConflictException('Its e-invoice changed meanwhile; refresh');
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'EINVOICE', entityId: row.id, newValues: { documentType: dto.documentType, documentNumber: row.documentNumber, request: row.requests } });
    return this.get(companyId, row.id);
  }

  /** Cancels an IRN at the portal (within 24 hours of its acknowledgement); the document can then be voided. */
  async cancel(user: RequestUser, companyId: string, id: string, dto: { reason: IrnCancelReason; remark: string }) {
    const row = await this.prisma.einvoiceDocument.findFirst({ where: { id, companyId }, include: { registration: { select: sellerSelect } } });
    if (!row) throw new NotFoundException('E-invoice not found');
    assertShopScope(user, await this.documentShop(companyId, row.documentType, row.documentId));
    if (row.status !== EinvoiceStatus.GENERATED || !row.irn) throw new BadRequestException('Only an e-invoice with an IRN can be cancelled');
    if (!row.ackDate || Date.now() - row.ackDate.getTime() > DAY_MS) {
      throw new BadRequestException('The portal cancels an IRN only within 24 hours of its acknowledgement; issue a credit note instead');
    }
    const remark = dto.remark.trim();
    if (!remark) throw new BadRequestException('Say why the IRN is cancelled');
    const irn = row.irn;
    try {
      await this.portal.callWithSession(
        row.registration,
        { operation: 'CANCEL_IRN', documentType: row.documentType, documentId: row.documentId },
        (provider, session) => provider.cancelIrn(session, irn, dto.reason, remark),
        (r) => ({ irn: r.irn, cancelledAt: r.cancelledAt.toISOString() }),
      );
    } catch (error) {
      throw this.portal.refused(error, 'The GST portal did not cancel the IRN');
    }
    const moved = await this.prisma.einvoiceDocument.updateMany({
      where: { id, status: EinvoiceStatus.GENERATED },
      data: { status: EinvoiceStatus.CANCELLED, cancelledAt: new Date(), cancelReason: dto.reason, cancelRemark: remark, updatedById: user.id },
    });
    if (moved.count !== 1) throw new ConflictException('The e-invoice changed meanwhile; refresh');
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EINVOICE', entityId: id, newValues: { status: EinvoiceStatus.CANCELLED, irn, reason: dto.reason, remark } });
    return this.get(companyId, id);
  }

  /**
   * The worker's part: the IRN for a pending e-invoice. Failures that someone must fix (the document incomplete, the
   * portal refusing it, no credentials) are recorded at once; the portal or network being unavailable throws so the job
   * runs again, and is recorded on the last attempt.
   */
  async process(einvoiceId: string, opts: { finalAttempt: boolean }): Promise<EinvoiceOutcome> {
    const row = await this.prisma.einvoiceDocument.findUnique({ where: { id: einvoiceId }, include: { registration: { select: sellerSelect } } });
    if (!row || row.status !== EinvoiceStatus.PENDING) return 'skipped';
    const loaded = await this.source(row.documentType, row.documentId, row.registration);
    if (!loaded || loaded.void) {
      await this.prisma.einvoiceDocument.updateMany({
        where: { id: row.id, status: EinvoiceStatus.PENDING },
        data: { status: EinvoiceStatus.CANCELLED, emailPending: false, cancelledAt: new Date(), cancelReason: 'DOCUMENT_VOID', cancelRemark: 'The document was voided before it had an IRN' },
      });
      return 'withdrawn';
    }
    const { payload, problems } = buildEinvoicePayload(loaded.source);
    if (!payload) return this.fail(row.id, 'INCOMPLETE', problems.join(' '));
    let result: IrnResult;
    try {
      result = await this.portal.callWithSession(
        row.registration,
        { operation: 'GENERATE_IRN', documentType: row.documentType, documentId: row.documentId },
        (provider, session) => provider.generateIrn(session, payload),
        (r) => ({ irn: r.irn, ackNumber: r.ackNumber, ackDate: r.ackDate.toISOString() }),
      );
    } catch (error) {
      const retryable = !(error instanceof GspError) || error.retryable;
      if (retryable && !opts.finalAttempt) throw error;
      return this.fail(row.id, error instanceof GspError ? error.code : 'UNAVAILABLE', error instanceof Error ? error.message : String(error));
    }
    // An IRN the portal issued is always kept, even for a document voided meanwhile, which must then have it cancelled.
    const voided = (await this.source(row.documentType, row.documentId, row.registration))?.void ?? false;
    await this.prisma.einvoiceDocument.update({
      where: { id: row.id },
      data: {
        status: EinvoiceStatus.GENERATED,
        provider: row.registration.gspProvider,
        irn: result.irn,
        ackNumber: result.ackNumber,
        ackDate: result.ackDate,
        signedInvoice: result.signedInvoice,
        signedQrCode: result.signedQrCode,
        generatedAt: new Date(),
        emailPending: false,
        errorCode: voided ? 'DOCUMENT_VOID' : null,
        errorMessage: voided ? 'The document was voided while its IRN was being generated: cancel the IRN' : null,
        cancelledAt: null,
        cancelReason: null,
        cancelRemark: null,
      },
    });
    // The invoice's email waited for its IRN; it goes out now, PDF and all.
    if (row.emailPending && !voided && row.createdById && row.documentType !== EinvoiceDocumentType.CREDIT_NOTE) {
      await this.invoices.sendCreatedEmailAfterIrn(row.documentId, row.createdById).catch((error: Error) => this.logger.warn(`Invoice ${row.documentNumber}: email after its IRN not sent: ${error.message}`));
    }
    return 'generated';
  }

  private async fail(id: string, code: string, message: string): Promise<EinvoiceOutcome> {
    await this.prisma.einvoiceDocument.updateMany({
      where: { id, status: EinvoiceStatus.PENDING },
      data: { status: EinvoiceStatus.FAILED, errorCode: code.slice(0, 50), errorMessage: message.slice(0, 2000) },
    });
    return 'failed';
  }

  /** The shop a document belongs to, if it is this company's. */
  private async documentShop(companyId: string, documentType: EinvoiceDocumentType, documentId: string): Promise<string> {
    const doc =
      documentType === EinvoiceDocumentType.CREDIT_NOTE
        ? await this.prisma.creditNote.findFirst({ where: { id: documentId, shop: { companyId } }, select: { shopId: true } })
        : await this.prisma.invoiceHeader.findFirst({ where: { id: documentId, shop: { companyId }, kind: documentType === EinvoiceDocumentType.DEBIT_NOTE ? InvoiceKind.DEBIT_NOTE : InvoiceKind.INVOICE }, select: { shopId: true } });
    if (!doc) throw new NotFoundException('Document not found');
    return doc.shopId;
  }

  /** The document as the e-invoice builder takes it, seller from the GST registration it is issued under. */
  private async source(documentType: EinvoiceDocumentType, documentId: string, registration: Seller): Promise<{ source: EinvoiceSource; void: boolean } | null> {
    const seller = { gstin: registration.gstin, legalName: registration.legalName, tradeName: registration.tradeName, address: registration.address, location: registration.location, pincode: registration.pincode };
    const buyer = (c: { customerName: string; taxId: string | null; street: string | null; city: string | null; postalCode: string | null }, placeOfSupply: string | null) => ({
      gstin: c.taxId?.trim().toUpperCase() || null,
      name: c.customerName,
      street: c.street,
      city: c.city,
      pincode: c.postalCode?.trim() || null,
      placeOfSupply,
    });

    // What the GST portal last said the buyer is registered as (GSTIN lookups), so an SEZ mismatch is caught here.
    const registeredAs = async (gstin: string | null) =>
      gstin && isValidGstin(gstin) ? ((await this.prisma.gstinLookup.findUnique({ where: { companyId_gstin: { companyId: registration.companyId, gstin } }, select: { registrationType: true } }))?.registrationType ?? null) : null;

    if (documentType === EinvoiceDocumentType.CREDIT_NOTE) {
      const note = await this.prisma.creditNote.findUnique({
        where: { id: documentId },
        select: {
          creditNumber: true,
          creditDate: true,
          status: true,
          amount: true,
          customer: customerSelect,
          invoice: { select: { invoiceNumber: true, invoiceDate: true, placeOfSupply: true, invoiceType: true, exportCountry: true } },
          items: { orderBy: { lineNo: 'asc' }, select: lineSelect },
          return: {
            select: {
              items: { select: { quantity: true, uom: true, cgstRate: true, sgstRate: true, igstRate: true, taxableValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true, product: productSelect } },
            },
          },
        },
      });
      if (!note) return null;
      const lines = note.items.length
        ? note.items.map(fromStored)
        : (note.return?.items ?? []).map((l) => storedLine({ ...l, gstRate: D(l.cgstRate).add(l.sgstRate).add(l.igstRate), taxable: l.taxableValue }));
      return {
        void: note.status === CreditNoteStatus.VOID,
        source: {
          documentType: 'CREDIT_NOTE',
          number: note.creditNumber,
          date: note.creditDate,
          seller,
          buyer: buyer(note.customer, note.invoice?.placeOfSupply ?? null),
          lines,
          total: D(note.amount),
          preceding: note.invoice ? { number: note.invoice.invoiceNumber, date: note.invoice.invoiceDate } : null,
          // A note on an export, SEZ supply or deemed export is of its invoice's kind (slice 9.3b).
          invoiceType: note.invoice?.invoiceType ?? null,
          exportDetails: isExport(note.invoice?.invoiceType) ? { country: note.invoice!.exportCountry, portCode: null, shippingBillNumber: null, shippingBillDate: null, currency: null } : null,
          buyerRegistrationType: await registeredAs(note.customer.taxId?.trim().toUpperCase() ?? null),
        },
      };
    }

    const invoice = await this.prisma.invoiceHeader.findUnique({
      where: { id: documentId },
      select: {
        invoiceNumber: true,
        invoiceDate: true,
        status: true,
        kind: true,
        totalValue: true,
        placeOfSupply: true,
        currency: true,
        fxRateUsed: true,
        invoiceType: true,
        exportCountry: true,
        exportPortCode: true,
        shippingBillNumber: true,
        shippingBillDate: true,
        customer: customerSelect,
        againstInvoice: { select: { invoiceNumber: true, invoiceDate: true } },
        items: { orderBy: { lineNo: 'asc' }, select: lineSelect },
        salesOrder: {
          select: {
            items: { select: { quantity: true, uom: true, discountAmount: true, lineValue: true, taxAmount: true, cgstRate: true, sgstRate: true, igstRate: true, cessRate: true, cessAmount: true, product: productSelect } },
          },
        },
      },
    });
    if (!invoice) return null;
    const documentLines = invoice.items.length
      ? invoice.items.map(fromStored)
      : (invoice.salesOrder?.items ?? []).map((l) => ({ ...salesOrderLine(l), discount: D(l.discountAmount), cessRate: D(l.cessRate) }));
    // An e-invoice is in rupees: a foreign-currency export's lines at its rate (slice 9.3b), its value their sum.
    const rate = documentRate(invoice);
    const foreign = !rate.eq(1);
    const lines: EinvoiceLine[] = foreign
      ? documentLines.map((l) => ({ ...l, taxable: toBase(l.taxable, rate), cgst: toBase(l.cgst, rate), sgst: toBase(l.sgst, rate), igst: toBase(l.igst, rate), cess: toBase(l.cess, rate), discount: l.discount ? toBase(l.discount, rate) : l.discount }))
      : documentLines;
    return {
      void: invoice.status === InvoiceStatus.VOID,
      source: {
        documentType: invoice.kind === InvoiceKind.DEBIT_NOTE ? 'DEBIT_NOTE' : 'INVOICE',
        number: invoice.invoiceNumber,
        date: invoice.invoiceDate,
        seller,
        buyer: buyer(invoice.customer, invoice.placeOfSupply),
        lines,
        total: foreign ? null : D(invoice.totalValue),
        preceding: invoice.againstInvoice ? { number: invoice.againstInvoice.invoiceNumber, date: invoice.againstInvoice.invoiceDate } : null,
        invoiceType: invoice.invoiceType,
        exportDetails: isExport(invoice.invoiceType)
          ? { country: invoice.exportCountry, portCode: invoice.exportPortCode, shippingBillNumber: invoice.shippingBillNumber, shippingBillDate: invoice.shippingBillDate, currency: foreign ? invoice.currency : null }
          : null,
        buyerRegistrationType: await registeredAs(invoice.customer.taxId?.trim().toUpperCase() ?? null),
      },
    };
  }
}
