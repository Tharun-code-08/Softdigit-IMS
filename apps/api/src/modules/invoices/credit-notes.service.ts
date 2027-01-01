import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { companyPricesIncludeTax } from '../../common/gst/prices-include-tax';
import { toStockLines } from '../units/unit-conversion';
import { requireCompanyId as companyOf } from '../../common/utils/shop-scope';
import { AuditAction, CreditNoteStatus, DocumentEmailTrigger, EinvoiceDocumentType, GstInvoiceType, InvoiceStatus, Prisma } from '@prisma/client';
import { assertBaseCurrencyInvoice } from '../accounting/posting/document-fx';
import { assertNoLiveDeferral } from '../accounting/deferred/deferred.service';
import { OutboxService } from '../../common/event-platform/outbox.service';
import { renderHtmlToPdfBuffer } from '../../common/pdf/html-to-pdf.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import { invoiceOpenBalance } from '../../common/utils/invoice-balance';
import { roundMoney } from '../../common/utils/money';
import { pageOrWhole } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { assertShopScope, shopListWhere } from '../../common/utils/shop-scope';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { documentDimensions, storedDimensions } from '../accounting/dimensions/dimension-rules';
import { creditNoteLines } from '../accounting/posting/sales-lines';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import { EINVOICE_SUMMARY_SELECT, EinvoiceRequestService, einvoiceStatuses } from '../accounting/posting/einvoice-request.service';
import { AuditService } from '../audit/audit.service';
import { applyCreditToInvoice } from './apply-credit';
import { DocumentNumberService } from '../stock/document-number.service';
import { buildCreditNotePdfViewModel, creditNotePdfFilename, renderCreditNoteHtml } from '../../common/pdf/builders/credit-note.builder';
import type { CreateCreditNoteDto, ListCreditNotesDto } from './dto/credit-note.dto';
import { emitInvoicePaid } from './invoice-paid.event';
import { buildInvoiceLines, totalsOf } from './invoice-lines';
import { documentTaxTemplate, templateAccounts } from '../../common/tax/document-tax';
import { companyInvoicePaperSize, type PaperSize } from '../../common/pdf/paper-size';
import { DocumentEmailService } from '../document-email/document-email.service';
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { creditNoteDefaults } from '../email-notifications/email-notifications.outbound';
import { formatDocumentCurrency, formatDocumentDate } from '../../common/pdf/document-pdf.formatters';

const detail = {
  customer: { select: { id: true, customerName: true, customerCode: true } },
  invoice: { select: { id: true, invoiceNumber: true } },
  return: { select: { id: true, returnNumber: true } },
  items: { orderBy: { lineNo: 'asc' } },
  refunds: { select: { amount: true, method: true, refundDate: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.CreditNoteInclude;

/** What of a note was handed back in money: part of its used credit, the rest being set against invoices. */
const handedBackOf = (note: { refunds?: { amount: Prisma.Decimal }[] }) => (note.refunds ?? []).reduce((sum, refund) => sum.add(refund.amount), new Prisma.Decimal(0));

/**
 * Credit notes. Those from customer returns are made by the return; these are
 * the others: a price adjustment, a discount after the sale, a correction, with
 * their own lines and GST. Books active: Dr Sales Returns and Output GST / Cr
 * Debtors. A credit note against an invoice settles that invoice first; the
 * rest stays unapplied for another invoice. One that is not applied yet can be
 * voided (its voucher reversed).
 */
@Injectable()
export class CreditNotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbers: DocumentNumberService,
    private readonly vouchers: DocumentVoucherService,
    private readonly outbox: OutboxService,
    private readonly einvoices: EinvoiceRequestService,
    private readonly documentEmail: DocumentEmailService,
    private readonly emailNotifications: EmailNotificationsService,
  ) {}

  async list(user: RequestUser, query: ListCreditNotesDto) {
    if (query.shop_id) assertShopScope(user, query.shop_id);
    const search = searchTerm(query.search);
    const { args, answer } = pageOrWhole(query, 200);
    const notes = await this.prisma.creditNote.findMany({
      where: {
        shop: shopListWhere(user),
        customerId: query.customer_id,
        shopId: query.shop_id,
        ...(search
          ? {
              OR: [
                { creditNumber: { contains: search, mode: 'insensitive' as const } },
                { customer: { customerName: { contains: search, mode: 'insensitive' as const } } },
                { invoice: { invoiceNumber: { contains: search, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      orderBy: [{ creditDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      ...args,
      include: { customer: detail.customer, invoice: detail.invoice, return: detail.return, refunds: detail.refunds },
    });
    // Each one's e-invoice status (IRN), where it has one.
    const einvoices = await einvoiceStatuses(this.prisma, notes.map((n) => n.id));
    return answer(notes.map((n) => ({ ...n, handedBack: handedBackOf(n), einvoice: einvoices.get(n.id) ?? null })));
  }

  async get(user: RequestUser, id: string) {
    const note = await this.prisma.creditNote.findUnique({ where: { id }, include: detail });
    if (!note) throw new NotFoundException('Credit note not found');
    assertShopScope(user, note.shopId);
    // Its e-invoice (IRN), when it has one or one was asked for.
    const einvoice = await this.prisma.einvoiceDocument.findUnique({
      where: { documentType_documentId: { documentType: EinvoiceDocumentType.CREDIT_NOTE, documentId: note.id } },
      select: EINVOICE_SUMMARY_SELECT,
    });
    return { ...note, handedBack: handedBackOf(note), einvoice };
  }

  /**
   * A credit note as it would be made, without saving it: its lines with GST and totals, worked out by the same code
   * as create. Against an invoice, also how much of it settles that invoice and how much stays as credit.
   */
  async preview(user: RequestUser, dto: CreateCreditNoteDto) {
    return this.prisma.$transaction(async (tx) => {
      const draft = await this.draft(tx, user, dto);
      let appliesToInvoice: Prisma.Decimal | null = null;
      if (dto.invoiceId) {
        const invoice = await tx.invoiceHeader.findUniqueOrThrow({ where: { id: dto.invoiceId }, select: { totalValue: true, paidValue: true, creditedValue: true } });
        appliesToInvoice = Prisma.Decimal.max(0, Prisma.Decimal.min(draft.totals.totalValue, invoiceOpenBalance(invoice)));
      }
      return {
        shopId: draft.shopId,
        supplyType: draft.supplyType,
        placeOfSupply: draft.placeOfSupply,
        pricesIncludeTax: draft.pricesIncludeTax,
        lines: draft.rows,
        totals: { ...draft.totals, taxableValue: roundSum(draft.rows.map((r) => r.taxableValue)) },
        /** Against an invoice: what settles it now, and what stays as credit for another invoice. */
        appliesToInvoice,
        leftAsCredit: appliesToInvoice ? roundMoney(draft.totals.totalValue.sub(appliesToInvoice)) : null,
      };
    });
  }

  /** The checks, lines, GST and tax template of a would-be credit note, shared by preview and create. */
  private async draft(tx: Prisma.TransactionClient, user: RequestUser, dto: CreateCreditNoteDto) {
    const customer = await tx.customer.findUnique({ where: { id: dto.customerId }, select: { shopId: true, taxId: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    let shopId = dto.shopId ?? customer.shopId;
    let invoiceTemplateId: string | null = null;
    let invoicePlace: string | null = null;
    // Credited as the invoice was taxed: an export or SEZ supply in IGST, one under a letter of undertaking with none (9.3).
    let invoiceType: GstInvoiceType = GstInvoiceType.REGULAR;
    let pricesIncludeTax: boolean | undefined;
    // Its accounting dimensions (10.1b): as given, else (below) its invoice's.
    let [dimensions] = await documentDimensions(tx, companyOf(user), [{ at: 'Dimensions', raw: dto.dimensions }]);
    if (dto.invoiceId) {
      const invoice = await tx.invoiceHeader.findUnique({ where: { id: dto.invoiceId }, select: { customerId: true, shopId: true, status: true, invoiceNumber: true, taxTemplateId: true, placeOfSupply: true, currency: true, fxRateUsed: true, invoiceType: true, pricesIncludeTax: true, dimensions: true } });
      if (invoice) await assertBaseCurrencyInvoice(tx, invoice, 'A credit note');
      if (invoice) await assertNoLiveDeferral(tx, { id: dto.invoiceId, invoiceNumber: invoice.invoiceNumber }, 'A credit note');
      if (!invoice || invoice.customerId !== dto.customerId) throw new BadRequestException("The invoice must be this customer's");
      if (invoice.status === InvoiceStatus.VOID) throw new BadRequestException(`Invoice ${invoice.invoiceNumber} is void`);
      if (dto.shopId && dto.shopId !== invoice.shopId) throw new BadRequestException("The credit note is in the invoice's shop");
      shopId = invoice.shopId;
      invoiceTemplateId = invoice.taxTemplateId;
      invoicePlace = invoice.placeOfSupply;
      invoiceType = invoice.invoiceType;
      pricesIncludeTax = invoice.pricesIncludeTax;
      if (dto.dimensions === undefined) dimensions = storedDimensions(invoice.dimensions);
    }
    if (!shopId) throw new BadRequestException('Choose the shop');
    assertShopScope(user, shopId);
    // Credit notes follow the invoice's rates; free lines come from pricing rules on sales (B2.1c).
    if (dto.items.some((item) => item.isFree)) throw new BadRequestException('A credit note has no free lines');
    // B3.1c-2: credit notes are in each product's stock unit (as the invoice's lines are kept).
    const { entries } = await toStockLines(tx, companyOf(user), dto.items);
    const inAnotherUnit = entries.findIndex(Boolean);
    if (inAnotherUnit >= 0) throw new BadRequestException(`Line ${inAnotherUnit + 1}: credit it in the product's stock unit`);

    // Against an invoice, credited where the invoice was supplied (an invoice from before places of supply were
    // kept was taxed by GSTINs alone: the over-the-counter rule); without one, where the customer is.
    const effectivePricesIncludeTax = pricesIncludeTax ?? (await companyPricesIncludeTax(tx, user.companyId));
    const { rows, supplyType, placeOfSupply } = await buildInvoiceLines(tx, {
      shopId,
      customerId: dto.customerId,
      items: dto.items,
      placeOfSupply: invoicePlace,
      overTheCounter: Boolean(dto.invoiceId) && !invoicePlace,
      invoiceType,
      // Credited on the invoice's own pricing basis; without one, the company's.
      pricesIncludeTax: effectivePricesIncludeTax,
    });
    // Against an invoice, the tax is reversed on the invoice's own tax accounts (its template, else the defaults);
    // without one, on the template the rules pick.
    const tax = dto.invoiceId
      ? { templateId: invoiceTemplateId, accounts: await templateAccounts(tx, invoiceTemplateId) }
      : await documentTaxTemplate(tx, shopId, { kind: 'SALES', partyGstin: customer.taxId, partyStateCode: placeOfSupply, supply: supplyType });
    const totals = totalsOf(rows);
    if (totals.totalValue.lte(0)) throw new BadRequestException('A credit note credits more than nothing');
    return { shopId, rows, totals, supplyType, placeOfSupply, tax, dimensions, pricesIncludeTax: effectivePricesIncludeTax };
  }

  async create(user: RequestUser, dto: CreateCreditNoteDto) {
    const key = dto.idempotencyKey?.trim() || undefined;
    const scope = `credit-note:create:company:${companyOf(user)}`;
    const { idempotencyKey: _key, ...payload } = dto;
    const fingerprint = idempotencyFingerprint(payload);
    return this.prisma.$transaction(async (tx) => {
      // A retry with the same key (the first answer lost on the way) returns the credit note it made.
      await lockIdempotencyKey(tx, key, scope);
      const prior = await getIdempotentResult<{ creditNoteId: string; fingerprint?: string }>(tx, key, scope);
      assertIdempotentPayload(prior, fingerprint);
      if (prior?.creditNoteId) {
        const existing = await tx.creditNote.findUnique({ where: { id: prior.creditNoteId }, include: detail });
        if (existing) {
          assertShopScope(user, existing.shopId);
          return existing;
        }
      }
      // Held as a return holds it, so a return of this invoice checked meanwhile counts this note.
      if (dto.invoiceId) await tx.$queryRaw`SELECT id FROM invoice_header WHERE id = ${dto.invoiceId}::uuid FOR UPDATE`;
      const { shopId, rows, totals, tax, dimensions } = await this.draft(tx, user, dto);
      // Undated: today in the shop's own calendar, numbered by the moment itself.
      const now = new Date();
      const creditDate = dto.creditDate ? new Date(dto.creditDate) : await shopToday(tx, shopId, now);
      const note = await tx.creditNote.create({
        data: {
          creditNumber: await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'CN', date: dto.creditDate ? creditDate : now }),
          creditDate,
          shopId,
          customerId: dto.customerId,
          invoiceId: dto.invoiceId ?? null,
          status: CreditNoteStatus.ISSUED,
          amount: totals.totalValue,
          taxableValue: roundSum(rows.map((r) => r.taxableValue)),
          cgstAmount: totals.totalCgst,
          sgstAmount: totals.totalSgst,
          igstAmount: totals.totalIgst,
          cessAmount: totals.totalCess,
          taxTemplateId: tax.templateId,
          reason: dto.reason.trim(),
          remarks: dto.remarks?.trim() || null,
          dimensions,
          createdById: user.id,
          items: {
            create: rows.map((r) => ({
              lineNo: r.lineNo,
              productId: r.productId,
              description: r.description,
              hsnCode: r.hsnCode,
              quantity: r.quantity,
              uom: r.uom,
              unitPrice: r.unitPrice,
              discountAmount: r.discountAmount,
              gstRate: r.gstRate,
              taxableValue: r.taxableValue,
              cgstAmount: r.cgstAmount,
              sgstAmount: r.sgstAmount,
              igstAmount: r.igstAmount,
              cessRate: r.cessRate,
              cessPerUnit: r.cessPerUnit,
              cessAmount: r.cessAmount,
              lineValue: r.lineValue,
            })),
          },
        },
      });
      await this.vouchers.post(tx, {
        shopId,
        sourceType: 'CREDIT_NOTE',
        sourceId: note.id,
        sourceEvent: 'POST',
        postingDate: creditDate,
        reference: note.creditNumber,
        description: `Credit note ${note.creditNumber}: ${note.reason}`.slice(0, 500),
        createdById: user.id,
        lines: creditNoteLines(note, tax.accounts),
      });
      // B2B under a GSTIN with e-invoicing on: its IRN is asked for once this commits.
      await this.einvoices.requestInTx(tx, { documentType: EinvoiceDocumentType.CREDIT_NOTE, documentId: note.id, userId: user.id });
      if (dto.invoiceId) {
        await applyCreditToInvoice(tx, { creditNoteId: note.id, invoiceId: dto.invoiceId, userId: user.id }, (invoice) => emitInvoicePaid(this.outbox, tx, invoice));
      }
      await this.audit.logTenant(
        user,
        { action: AuditAction.CREATE, entityType: 'CREDIT_NOTE', entityId: note.id, newValues: { creditNumber: note.creditNumber, amount: note.amount.toFixed(2), invoiceId: note.invoiceId, reason: note.reason } },
        tx,
      );
      await setIdempotentResult(tx, key, { creditNoteId: note.id, fingerprint }, user.id, scope);
      return tx.creditNote.findUniqueOrThrow({ where: { id: note.id }, include: detail });
    });
  }

  /** Void a credit note made without a return that has not been applied: its voucher is reversed, dated today. */
  async void(user: RequestUser, id: string, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      const note = await tx.creditNote.findUnique({ where: { id } });
      if (!note) throw new NotFoundException('Credit note not found');
      assertShopScope(user, note.shopId);
      if (note.returnId) throw new BadRequestException("A return's credit note goes with its return");
      if (note.status === CreditNoteStatus.VOID) return tx.creditNote.findUniqueOrThrow({ where: { id }, include: detail });
      if (new Prisma.Decimal(note.appliedAmt).gt(0)) throw new ConflictException('This credit note has been applied to an invoice; it cannot be voided');
      // A live IRN must be cancelled first; a pending or failed e-invoice request is withdrawn with the note.
      await this.einvoices.beforeVoid(tx, EinvoiceDocumentType.CREDIT_NOTE, id, user.id);
      const why = reason.trim();
      const moved = await tx.creditNote.updateMany({
        where: { id, status: note.status, appliedAmt: note.appliedAmt },
        data: { status: CreditNoteStatus.VOID, remarks: [note.remarks, `Voided: ${why}`].filter(Boolean).join(' · ').slice(0, 500), updatedById: user.id },
      });
      if (moved.count !== 1) throw new ConflictException('The credit note changed meanwhile; refresh and retry');
      await this.vouchers.reverseOrMirror(tx, {
        shopId: note.shopId,
        sourceType: 'CREDIT_NOTE',
        sourceId: note.id,
        originalEvent: 'POST',
        event: 'VOID',
        reference: note.creditNumber,
        description: `Credit note ${note.creditNumber} voided: ${why}`.slice(0, 500),
        createdById: user.id,
        lines: creditNoteLines(note, await templateAccounts(tx, note.taxTemplateId)),
      });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'CREDIT_NOTE', entityId: id, newValues: { status: 'VOID', reason: why } }, tx);
      return tx.creditNote.findUniqueOrThrow({ where: { id }, include: detail });
    });
  }

  /** Emails the credit note, with its PDF, to the customer it was issued to (or the address the composer chose). */
  async sendToCustomer(user: RequestUser, id: string, options?: DocumentSendOptions) {
    const note = await this.get(user, id);
    if (note.status === CreditNoteStatus.VOID) throw new BadRequestException('A voided credit note cannot be emailed.');
    const customer = await this.prisma.customer.findUnique({ where: { id: note.customerId }, select: { email: true, customerName: true } });
    const recipient = documentRecipient(
      customer?.email,
      options,
      `Customer email is missing for "${customer?.customerName ?? 'this customer'}". Add an email on the customer record and try again.`,
    );
    const shop = await this.prisma.shop.findUnique({ where: { id: note.shopId }, select: { companyId: true, company: { select: { companyName: true } } } });
    if (!shop?.companyId) throw new BadRequestException('Shop not linked to a company');
    const companyName = shop.company?.companyName ?? 'Company';
    const defaults = creditNoteDefaults({
      customerName: customer?.customerName ?? note.customer.customerName,
      creditNoteNumber: note.creditNumber,
      creditDate: formatDocumentDate(note.creditDate),
      amount: formatDocumentCurrency(Number(note.amount)),
      invoiceNumber: note.invoice?.invoiceNumber ?? null,
      companyName,
    });
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      note.shopId,
      'credit_note_customer',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) throw new BadRequestException('Credit note email notifications are disabled in settings.');
    return this.documentEmail.sendRenderedDocument(user, {
      ...sendExtras(options, { customerId: note.customerId }),
      entityType: 'credit-note',
      entityId: note.id,
      documentNumber: note.creditNumber,
      templateId: 'credit_note_customer',
      companyId: shop.companyId,
      shopId: note.shopId,
      recipient,
      prepared,
      fromName: companyName,
      trigger: options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL,
      pdf: () => this.pdf(user, note.id),
    });
  }

  /** The credit note as a PDF, on the company's invoice paper (half A4 unless it chose full A4) or the one asked for. */
  async pdf(user: RequestUser, id: string, paper?: PaperSize | null) {
    const note = await this.get(user, id);
    const viewModel = await buildCreditNotePdfViewModel(this.prisma, note.id);
    const shop = await this.prisma.shop.findUnique({ where: { id: note.shopId }, select: { companyId: true } });
    const size = paper ?? (await companyInvoicePaperSize(this.prisma, shop?.companyId));
    return { buffer: await renderHtmlToPdfBuffer(renderCreditNoteHtml(viewModel), { paper: size }), filename: creditNotePdfFilename(note.creditNumber) };
  }
}

const roundSum = (values: Prisma.Decimal[]) => values.reduce((s, v) => s.add(v), new Prisma.Decimal(0)).toDecimalPlaces(2);
