import { BadRequestException, Injectable } from '@nestjs/common';
import { CreditNoteStatus, EinvoiceDocumentType, EinvoiceStatus, GstInvoiceType, InvoiceKind, InvoiceStatus, Prisma } from '@prisma/client';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { INVOICE_TYPE_LABEL } from '../../../common/utils/gst-invoice-type';
import { isValidGstin } from '../../../common/utils/gstin';
import { isForeignDocument } from '../posting/document-fx';

export const EINVOICE_REQUESTED = 'einvoice.requested';

/** What a document's own page shows of its e-invoice. */
export const EINVOICE_SUMMARY_SELECT = {
  id: true,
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
} as const;

type Tx = Prisma.TransactionClient;

export type EinvoiceEligibility =
  | { ok: true; companyId: string; registrationId: string; number: string }
  | { ok: false; reason: string };

/** Each listed document's e-invoice status and IRN, by document id, for document lists. */
export async function einvoiceStatuses(db: Pick<Prisma.TransactionClient, 'einvoiceDocument'>, documentIds: string[]) {
  if (!documentIds.length) return new Map<string, { status: EinvoiceStatus; irn: string | null }>();
  const rows = await db.einvoiceDocument.findMany({ where: { documentId: { in: documentIds } }, select: { documentId: true, status: true, irn: true } });
  return new Map(rows.map((r) => [r.documentId, { status: r.status, irn: r.irn }]));
}

/** The document an e-invoice is for: its number, shop, buyer's GSTIN and whether it is void. */
async function documentOf(tx: Tx, type: EinvoiceDocumentType, id: string) {
  if (type === EinvoiceDocumentType.CREDIT_NOTE) {
    const note = await tx.creditNote.findUnique({ where: { id }, select: { creditNumber: true, shopId: true, status: true, customer: { select: { taxId: true } }, invoice: { select: { invoiceType: true } } } });
    return (
      note && {
        number: note.creditNumber,
        shopId: note.shopId,
        buyerGstin: note.customer.taxId,
        live: note.status !== CreditNoteStatus.VOID && note.status !== CreditNoteStatus.DRAFT,
        kindMatches: true,
        invoiceType: note.invoice?.invoiceType ?? GstInvoiceType.REGULAR,
      }
    );
  }
  const invoice = await tx.invoiceHeader.findUnique({ where: { id }, select: { invoiceNumber: true, shopId: true, status: true, kind: true, currency: true, fxRateUsed: true, invoiceType: true, customer: { select: { taxId: true } } } });
  return (
    invoice && {
      number: invoice.invoiceNumber,
      shopId: invoice.shopId,
      buyerGstin: invoice.customer.taxId,
      live: invoice.status !== InvoiceStatus.VOID && invoice.status !== InvoiceStatus.DRAFT,
      kindMatches: (invoice.kind === InvoiceKind.DEBIT_NOTE) === (type === EinvoiceDocumentType.DEBIT_NOTE),
      currency: invoice.currency,
      fxRateUsed: invoice.fxRateUsed,
      invoiceType: invoice.invoiceType,
    }
  );
}

/**
 * What business documents need from e-invoicing (accounting roadmap slice 4.5a), with no dependencies beyond the outbox,
 * so the invoice, credit note, return and POS services can use it inside their own transactions:
 *
 * - `requestInTx`: a B2B invoice, debit note or credit note issued under a GSTIN that has e-invoicing on gets a PENDING
 *   e-invoice and an `einvoice.requested` event in the same transaction; the worker asks the GST portal once it commits
 *   (the portal is never called inside a document's transaction).
 * - `beforeVoid`: a document with a live IRN cannot be voided until its e-invoice is cancelled; a request still pending
 *   or failed is withdrawn with it.
 */
@Injectable()
export class EinvoiceRequestService {
  constructor(private readonly outbox: OutboxService) {}

  /** Whether the document gets an e-invoice: issued, B2B, under a GSTIN with e-invoicing on. */
  async eligibility(tx: Tx, documentType: EinvoiceDocumentType, documentId: string): Promise<EinvoiceEligibility> {
    const doc = await documentOf(tx, documentType, documentId);
    if (!doc || !doc.kindMatches) return { ok: false, reason: 'Document not found' };
    if (!doc.live) return { ok: false, reason: `${doc.number} is not issued (it is void or a draft)` };
    // Exports, SEZ supplies and deemed exports need their own e-invoice supply types and export details (slice 9.3b).
    if (doc.invoiceType !== GstInvoiceType.REGULAR) {
      return { ok: false, reason: `${doc.number} is ${INVOICE_TYPE_LABEL[doc.invoiceType].toLowerCase()}; such documents are not e-invoiced here yet, so generate their IRN on the e-invoice portal` };
    }
    if (!isValidGstin(doc.buyerGstin)) return { ok: false, reason: `${doc.number} is to a buyer without a valid GSTIN; only B2B documents get an e-invoice` };
    const shop = await tx.shop.findUnique({ where: { id: doc.shopId }, select: { companyId: true, gstRegistration: { select: { id: true, gstin: true, einvoiceEnabled: true, isActive: true } } } });
    const registration = shop?.gstRegistration;
    if (!shop?.companyId || !registration) return { ok: false, reason: `The shop of ${doc.number} has no GST registration` };
    if (!registration.isActive || !registration.einvoiceEnabled) return { ok: false, reason: `E-invoicing is off for ${registration.gstin}` };
    // An e-invoice is in rupees; foreign-currency (export) invoices are not e-invoiced yet.
    if ('currency' in doc && doc.currency && doc.fxRateUsed != null) {
      const books = await tx.accountingSettings.findUnique({ where: { companyId: shop.companyId }, select: { baseCurrency: true } });
      if (isForeignDocument(doc, books?.baseCurrency ?? 'INR')) return { ok: false, reason: `${doc.number} is in ${doc.currency}; foreign-currency invoices are not e-invoiced` };
    }
    return { ok: true, companyId: shop.companyId, registrationId: registration.id, number: doc.number };
  }

  /**
   * Inside the document's transaction: when it gets an e-invoice, a PENDING one (or a failed one asked for again) and
   * the event for the worker. Returns the e-invoice, or null when the document gets none or already has an IRN.
   */
  async requestInTx(tx: Tx, args: { documentType: EinvoiceDocumentType; documentId: string; userId?: string | null; holdEmail?: boolean }) {
    const eligible = await this.eligibility(tx, args.documentType, args.documentId);
    if (!eligible.ok) return null;
    const key = { documentType_documentId: { documentType: args.documentType, documentId: args.documentId } };
    const existing = await tx.einvoiceDocument.findUnique({ where: key, select: { id: true, status: true } });
    if (existing && existing.status !== EinvoiceStatus.FAILED && existing.status !== EinvoiceStatus.PENDING) return null;
    const now = new Date();
    const userId = args.userId ?? null;
    const row = existing
      ? await tx.einvoiceDocument.update({
          where: { id: existing.id },
          data: { status: EinvoiceStatus.PENDING, requests: { increment: 1 }, requestedAt: now, errorCode: null, errorMessage: null, updatedById: userId },
          select: { id: true, status: true, requests: true, documentNumber: true },
        })
      : await tx.einvoiceDocument.create({
          data: {
            companyId: eligible.companyId,
            registrationId: eligible.registrationId,
            documentType: args.documentType,
            documentId: args.documentId,
            documentNumber: eligible.number,
            status: EinvoiceStatus.PENDING,
            requests: 1,
            requestedAt: now,
            emailPending: Boolean(args.holdEmail),
            createdById: userId,
            updatedById: userId,
          },
          select: { id: true, status: true, requests: true, documentNumber: true },
        });
    await this.outbox.emit(tx, {
      eventType: EINVOICE_REQUESTED,
      eventVersion: 1,
      aggregateType: 'einvoice',
      aggregateId: row.id,
      companyId: eligible.companyId,
      payload: { einvoiceId: row.id, documentType: args.documentType, documentId: args.documentId, request: row.requests },
    });
    return row;
  }

  /** Before a document is voided: refused while it has a live IRN; a pending or failed request is withdrawn. */
  async beforeVoid(tx: Tx, documentType: EinvoiceDocumentType, documentId: string, userId: string) {
    const row = await tx.einvoiceDocument.findUnique({ where: { documentType_documentId: { documentType, documentId } }, select: { id: true, status: true } });
    if (!row) return;
    if (row.status === EinvoiceStatus.GENERATED) {
      throw new BadRequestException('The document has a live IRN: cancel its e-invoice first (the portal allows it within 24 hours), or issue a credit note');
    }
    if (row.status === EinvoiceStatus.PENDING || row.status === EinvoiceStatus.FAILED) {
      await tx.einvoiceDocument.update({
        where: { id: row.id },
        data: { status: EinvoiceStatus.CANCELLED, emailPending: false, cancelledAt: new Date(), cancelReason: 'DOCUMENT_VOID', cancelRemark: 'The document was voided before it had an IRN', updatedById: userId },
      });
    }
  }
}
