import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyPricesIncludeTax } from '../../common/gst/prices-include-tax';
import { toStockLines, withEntries } from '../units/unit-conversion';
import { assignableNode } from '../crm-groups/crm-nodes';
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DocumentWhatsAppService } from '../whatsapp-business/document-whatsapp.service';
import { OutboxService } from '../../common/event-platform/outbox.service';
import { invoiceCreatedEvent } from './invoice-created-event';
import { LinePricingService } from '../pricing/line-pricing.service';
import { AuditAction, CreditNoteStatus, DeferredKind, DocumentEmailTrigger, EinvoiceDocumentType, EwayBillStatus, GlPartyType, GstInvoiceType, GstSupplyType, InvoiceKind, InvoiceStatus, PaymentAllocationDocType, Prisma, SalesOrderStatus, DeliveryNoteStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, shopListWhere } from '../../common/utils/shop-scope';
import { asMoney, assertNonNegativeMoney, roundMoney } from '../../common/utils/money';
import { baseCurrencyForShop, normalizeCurrencyCode } from '../../common/utils/base-currency';
import { toBase } from '../accounting/fx/exchange-rates';
import { rateFor } from '../accounting/fx/rate-for';
import { documentRate, linesInBase } from '../accounting/posting/document-fx';
import { shopToday } from '../../common/utils/tenant-today';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { customersByPhone, phoneDigits } from '../../common/utils/list-search';
import { lockIdempotencyKey, tryGetIdempotentResult, trySetIdempotentResult, assertSamePhoneRequest, requestFingerprint } from '../../common/utils/idempotency';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { CreateInvoiceDto, type ExportDetailsDto } from './dto/create-invoice.dto';
import { VoidInvoiceDto } from './dto/void-invoice.dto';
import { SubscriptionService } from '../billing/subscription.service';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { invoiceCreatedDefaults } from '../email-notifications/email-notifications.outbound';
import type { InvoiceCreatedEmailContent } from '../../common/mail/transactional-email.templates';
import { formatEmailDate, formatEmailMoney } from '../../common/mail/email-formatters';
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { DocumentEmailService } from '../document-email/document-email.service';
import { customFieldsInput } from '../../common/config/custom-field-values';
import { withCustomFieldFilter } from '../../common/config/custom-field-values';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import { DocumentTermsService } from '../accounting/posting/document-terms.service';
import { cancelOpenPaymentRequests } from '../accounting/collections/open-payment-requests';
import { DeferredService } from '../accounting/deferred/deferred.service';
import { EINVOICE_SUMMARY_SELECT, EinvoiceRequestService, einvoiceStatuses } from '../accounting/posting/einvoice-request.service';
import { documentDimensions } from '../accounting/dimensions/dimension-rules';
import { invoiceGst, invoiceLines } from '../accounting/posting/sales-lines';
import { documentTaxTemplate, templateAccounts } from '../../common/tax/document-tax';
import { formatPlaceOfSupply } from '../../common/utils/gst-states';
import { exportDetails, type ExportDetails, INVOICE_TYPE_LABEL, isExport, underLut } from '../../common/utils/gst-invoice-type';
import { isValidGstin } from '../../common/utils/gstin';
import { isWalkInCustomer, walkInCustomerFor, walkInDetails } from '../../common/utils/casual-parties';
import { lutFor } from '../../common/tax/lut';
import { parsePlaceOfSupply, placeOfSupplyFor, shopGstStateCode, supplyTypeFor } from '../../common/utils/place-of-supply';
import { assertEntryDecimals } from '../../common/utils/entry-decimals';
import { buildInvoiceLines, linesFromDeliveryNote, linesFromSalesOrder, totalsOf, type InvoiceLineRow, type InvoiceTotals } from './invoice-lines';

export type InvoiceListQuery = {
  cf?: string;
  shop_id?: string;
  status?: InvoiceStatus;
  unpaid?: boolean;
  customer_id?: string;
  search?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
  take?: number;
};

/** An invoice's or debit note's e-invoice document type. */
const invoiceEinvoiceType = (kind: InvoiceKind) => (kind === InvoiceKind.DEBIT_NOTE ? EinvoiceDocumentType.DEBIT_NOTE : EinvoiceDocumentType.INVOICE);

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbers: DocumentNumberService,
    private readonly subscriptions: SubscriptionService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly documentEmail: DocumentEmailService,
    private readonly vouchers: DocumentVoucherService,
    private readonly terms: DocumentTermsService,
    private readonly einvoices: EinvoiceRequestService,
    private readonly deferred: DeferredService,
    private readonly linePricing: LinePricingService,
    /** invoice.created for webhooks; absent in hand-built unit tests. */
    @Optional() private readonly outbox?: OutboxService,
    /** Customer documents on the workspace's own WhatsApp number; absent in hand-built unit tests. */
    @Optional() private readonly documentWhatsApp?: DocumentWhatsAppService,
  ) {}

  async list(user: RequestUser, query: InvoiceListQuery = {}) {
    const take = clampTake(query.take);
    if (query.shop_id) assertShopScope(user, query.shop_id);

    const where: Prisma.InvoiceHeaderWhereInput = {
      shop: shopListWhere(user),
      ...(query.shop_id ? { shopId: query.shop_id } : {}),
    };
    if (query.status) where.status = query.status;
    // Beside `status`, not in its place: both asked for means both hold.
    if (query.unpaid) where.AND = [{ status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID] } }];
    if (query.customer_id) where.customerId = query.customer_id;
    const term = query.search?.trim();
    if (term) {
      // A phone number is found however it was typed: a walk-in buyer's (kept without spaces) and a customer's.
      const digits = phoneDigits(term);
      const byPhone = await customersByPhone(this.prisma, user, term);
      where.OR = [
        { invoiceNumber: { contains: term, mode: 'insensitive' } },
        { customer: { customerName: { contains: term, mode: 'insensitive' } } },
        // A walk-in buyer, by name or mobile number.
        { walkInName: { contains: term, mode: 'insensitive' } },
        { walkInPhone: { contains: term } },
        ...(digits ? [{ walkInPhone: { contains: digits } }] : []),
        ...(byPhone.length ? [{ customerId: { in: byPhone } }] : []),
      ];
    }
    if (query.date_from || query.date_to) {
      where.invoiceDate = {};
      if (query.date_from) where.invoiceDate.gte = new Date(query.date_from);
      if (query.date_to) where.invoiceDate.lte = new Date(query.date_to);
    }

    const rows = await this.prisma.invoiceHeader.findMany({
      where: withCustomFieldFilter(where, query.cf) as Prisma.InvoiceHeaderWhereInput,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      // Newest first; id is the unique tiebreaker that keeps cursor paging stable.
      orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: {
        customFields: true,
        id: true,
        invoiceNumber: true,
        invoiceDate: true,
        dueDate: true,
        status: true,
        totalValue: true,
        paidValue: true,
        creditedValue: true,
        // Amounts are in the invoice's currency; a receipt on a foreign one asks for its rate (6.1b).
        currency: true,
        fxRateUsed: true,
        salesOrderId: true,
        kind: true,
        againstInvoiceId: true,
        shopId: true,
        customerId: true,
        // An export's e-way bill goes to the port (slice 9.3b): the invoice list says which invoices are exports.
        invoiceType: true,
        // A credit note on it starts from its accounting dimensions (10.1b).
        dimensions: true,
        walkInName: true,
        walkInPhone: true,
        customer: { select: { id: true, customerCode: true, customerName: true } },
      },
    });
    const { items, meta } = buildMeta(rows, take);
    // Each one's e-invoice status (IRN), where it has one.
    const einvoices = await einvoiceStatuses(this.prisma, items.map((i) => i.id));
    return { data: items.map((i) => ({ ...i, einvoice: einvoices.get(i.id) ?? null })), meta };
  }

  /**
   * A foreign-currency invoice's rate to the base currency (accounting roadmap 6.1b): the one given; else for a sales
   * order's invoice with the books not active, the order's (as before, possibly none); else the company's rate on the
   * invoice date, refused when there is none or it is stale. One exception: a sales order without a rate from before
   * the books were activated. Until slice 0.4 (#401) every order said USD by the column default whatever its amounts
   * were in, so its invoice keeps no rate and the books keep it in the base currency, as they always posted such
   * invoices. Orders since activation (Shopify and WooCommerce imports among them) are in the currency they say.
   */
  private async invoiceRate(
    tx: Prisma.TransactionClient,
    input: { shopId: string; currency: string; invoiceDate: Date; given?: number; order: { rate: Prisma.Decimal | null; createdAt: Date } | null },
  ): Promise<Prisma.Decimal | null> {
    if (input.given) return new Prisma.Decimal(input.given);
    const booksCompany = await this.vouchers.activeCompany(tx, input.shopId);
    if (input.order) {
      if (!booksCompany) return input.order.rate;
      if (!input.order.rate) {
        const books = await tx.accountingSettings.findUnique({ where: { companyId: booksCompany }, select: { activatedAt: true } });
        if (!books?.activatedAt || input.order.createdAt < books.activatedAt) return null;
      }
      return (await rateFor(tx, booksCompany, input.currency, input.invoiceDate)).rate;
    }
    // A currency chosen on the invoice itself: the company's rate, whether or not the books are active yet.
    const companyId = booksCompany ?? (await tx.shop.findUnique({ where: { id: input.shopId }, select: { companyId: true } }))?.companyId;
    if (!companyId) throw new BadRequestException(`Give the exchange rate of an invoice in ${input.currency}`);
    return (await rateFor(tx, companyId, input.currency, input.invoiceDate)).rate;
  }

  /** The place of supply for this customer (as given, else from them, else the shop's state) and the GST it means. */
  private async supplyOf(tx: Prisma.TransactionClient, shopId: string, customerId: string, given: string | null, overTheCounter: boolean) {
    const [shop, customer] = await Promise.all([
      tx.shop.findUnique({ where: { id: shopId }, select: { taxId: true, gstRegistration: { select: { stateCode: true } } } }),
      tx.customer.findUnique({ where: { id: customerId }, select: { taxId: true, state: true } }),
    ]);
    const shopState = shopGstStateCode(shop);
    const placeOfSupply = placeOfSupplyFor({ given, customer, shopState, overTheCounter });
    return { placeOfSupply, supplyType: supplyTypeFor(shopState, placeOfSupply) };
  }

  /** The payment terms an invoice can name. */
  paymentTerms(user: RequestUser) {
    return this.terms.inUse(this.prisma, requireCompanyId(user));
  }

  /**
   * An invoice of its own lines as it would be created, without saving it: the lines with the server's prices, GST
   * and totals, worked out by the same code as create, when it is due, and whether it would go over the customer's
   * credit limit.
   */
  async preview(user: RequestUser, dto: CreateInvoiceDto) {
    if (!dto.items?.length || dto.salesOrderId || dto.deliveryNoteId) {
      throw new BadRequestException("A preview works out an invoice's own lines: send them in items (not a sales order or delivery note)");
    }
    const prepared = await this.prepareCreate(user, dto);
    const { shopId, invoiceDate, debitNote } = prepared;
    // A walk-in sale has its customer only now.
    const { customerId } = prepared.dto;
    return this.prisma.$transaction(async (tx) => {
      const pricesIncludeTax = await companyPricesIncludeTax(tx, user.companyId);
      const { rows, totals, supplyType, placeOfSupply } = await this.sentLines(tx, prepared, pricesIncludeTax);
      const base = await baseCurrencyForShop(tx, shopId);
      const currency = normalizeCurrencyCode(dto.currency) ?? base;
      let fxRateUsed: Prisma.Decimal | null = null;
      if (currency !== base) {
        if (debitNote) throw new BadRequestException(`Debit notes are in the base currency (${base})`);
        fxRateUsed = await this.invoiceRate(tx, { shopId, currency, invoiceDate, given: dto.exchangeRate, order: null });
      }
      // Told before saving, not refused: create refuses it (unless an approver overrides).
      let creditLimitWarning: string | null = null;
      try {
        await this.terms.assertWithinCreditLimit(tx, { shopId, customerId, amount: toBase(totals.totalValue, fxRateUsed ?? 1), override: dto.overrideCreditLimit, user });
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        creditLimitWarning = error.message;
      }
      const dueByTerms = await this.terms.dueDateOf(tx, {
        shopId,
        partyType: GlPartyType.CUSTOMER,
        partyId: customerId,
        documentDate: invoiceDate,
        total: totals.totalValue,
        templateId: dto.paymentTermsTemplateId,
      });
      return {
        shopId,
        invoiceDate,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : dueByTerms,
        currency,
        exchangeRate: fxRateUsed,
        pricesIncludeTax,
        supplyType,
        placeOfSupply,
        lines: rows,
        totals: { ...totals, taxableValue: roundMoney(rows.reduce((sum, r) => sum.add(r.taxableValue), new Prisma.Decimal(0))) },
        creditLimitWarning,
      };
    });
  }

  /** The checks before an invoice is saved and the lines as sent (in stock units, with suggested prices), shared by create and preview. */
  private async prepareCreate(user: RequestUser, dto: CreateInvoiceDto) {
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    assertShopScope(user, shopId);
    await this.subscriptions.assertFeatureForShop(shopId, 'invoices');
    await assertEntryDecimals(this.prisma, user.companyId, (dto.items ?? []).map((i) => ({ quantity: i.quantity, rate: i.unitPrice })));

    // A walk-in sale is billed to the plant's walk-in customer (made on first use, as the POS does).
    if (dto.walkIn) {
      if (dto.customerId) throw new BadRequestException('A walk-in sale is billed to the walk-in customer: leave customerId out');
      const walkInCustomer = await walkInCustomerFor(this.prisma, shopId, user.id);
      dto = { ...dto, customerId: walkInCustomer.id };
    }

    const customer = await this.prisma.customer.findUnique({
      where: { id: dto.customerId },
      select: { shopId: true, taxId: true, customerName: true, salesPersonId: true, customerCode: true },
    });
    if (!customer || customer.shopId !== shopId) {
      throw new BadRequestException('Customer must belong to the selected shop');
    }
    // The walk-in buyer's name (required on a walk-in sale; a debit note takes its invoice's buyer) and mobile number,
    // printed as the Bill To party. An invoice to the walk-in customer by its id (older clients) may leave them out.
    const namesGiven = Boolean(dto.walkInName?.trim() || dto.walkInPhone?.trim());
    if (namesGiven && !isWalkInCustomer(customer)) {
      throw new BadRequestException("A buyer's name and mobile number are only kept for the walk-in customer");
    }
    let walkIn: { walkInName: string | null; walkInPhone: string | null } = namesGiven ? walkInDetails(dto) : { walkInName: null, walkInPhone: null };

    // B3.5c: a delivered delivery note is invoiced as part of its order (all the order's rules apply), with the
    // note's lines as delivered.
    let deliveryNote: { id: string; dnNumber: string } | null = null;
    if (dto.deliveryNoteId) {
      if (dto.items?.length) throw new BadRequestException("A delivery note's invoice takes the note's lines");
      const note = await this.prisma.deliveryNote.findUnique({ where: { id: dto.deliveryNoteId }, select: { id: true, dnNumber: true, shopId: true, customerId: true, salesOrderId: true, status: true } });
      if (!note || note.shopId !== shopId) throw new NotFoundException('Delivery note not found');
      if (note.customerId !== dto.customerId) throw new BadRequestException("The invoice is to the delivery note's customer");
      if (note.status !== DeliveryNoteStatus.POSTED) throw new BadRequestException(`${note.dnNumber} hasn't been delivered; deliver it first`);
      if (dto.salesOrderId && dto.salesOrderId !== note.salesOrderId) throw new BadRequestException("The invoice is for the delivery note's order");
      dto = { ...dto, salesOrderId: note.salesOrderId };
      deliveryNote = { id: note.id, dnNumber: note.dnNumber };
    }
    if (dto.items?.length && dto.salesOrderId) {
      throw new BadRequestException('Give either the invoice lines or a sales order, not both');
    }
    // Where it is supplied: as given, else (below) from the customer. A debit note is supplied where its invoice was.
    let givenPlace = parsePlaceOfSupply(dto.placeOfSupply);
    let overTheCounter = false;
    // An export, SEZ supply or deemed export (slice 9.3); a debit note is of its invoice's kind.
    let invoiceType = dto.invoiceType ?? GstInvoiceType.REGULAR;
    let originalCountry: string | null = null;
    // A debit note charges more on an earlier invoice of the same customer and shop, with its own lines.
    const debitNote = dto.kind === InvoiceKind.DEBIT_NOTE;
    if (debitNote) {
      if (!dto.againstInvoiceId) throw new BadRequestException('A debit note names the invoice it charges on');
      if (!dto.items?.length || dto.salesOrderId) throw new BadRequestException('A debit note needs its own lines (not a sales order)');
      const original = await this.prisma.invoiceHeader.findUnique({ where: { id: dto.againstInvoiceId }, select: { customerId: true, shopId: true, status: true, kind: true, placeOfSupply: true, invoiceType: true, exportCountry: true, walkInName: true, walkInPhone: true } });
      if (!original || original.customerId !== dto.customerId || original.shopId !== shopId) {
        throw new BadRequestException("The debit note's invoice must be the same customer's, in the same shop");
      }
      if (original.kind !== InvoiceKind.INVOICE) throw new BadRequestException('A debit note charges on an invoice, not on another debit note');
      if (original.status === InvoiceStatus.VOID || original.status === InvoiceStatus.DRAFT) {
        throw new BadRequestException(`That invoice is ${original.status.toLowerCase()}`);
      }
      if (givenPlace && original.placeOfSupply && givenPlace !== original.placeOfSupply) {
        throw new BadRequestException(`A debit note is supplied where its invoice was (${formatPlaceOfSupply(original.placeOfSupply)})`);
      }
      // An invoice from before places of supply were kept was taxed by GSTINs alone: the over-the-counter rule.
      overTheCounter = !givenPlace && !original.placeOfSupply;
      givenPlace = givenPlace ?? original.placeOfSupply;
      if (dto.invoiceType && dto.invoiceType !== original.invoiceType) {
        throw new BadRequestException(`A debit note is of its invoice's kind (${INVOICE_TYPE_LABEL[original.invoiceType].toLowerCase()})`);
      }
      invoiceType = original.invoiceType;
      originalCountry = original.exportCountry;
      // A walk-in buyer's debit note is to the same buyer, unless named again.
      if (!walkIn.walkInName && original.walkInName) walkIn = { walkInName: original.walkInName, walkInPhone: original.walkInPhone };
    } else if (dto.againstInvoiceId) {
      throw new BadRequestException('Only a debit note names an earlier invoice');
    }
    // A walk-in sale names its buyer (asks for the name when none was given or carried over).
    if (dto.walkIn && !walkIn.walkInName) walkIn = walkInDetails(dto);
    if (!dto.items?.length && !dto.salesOrderId && dto.totalValue === undefined) {
      throw new BadRequestException("Give the invoice's lines, a sales order to invoice, or a total");
    }
    const clientTotal = dto.totalValue === undefined ? null : roundMoney(asMoney(dto.totalValue));
    if (clientTotal) assertNonNegativeMoney(clientTotal, 'Invoice total');

    // Undated: today in the shop's own calendar (the UTC date is still yesterday from midnight to 05:30 IST).
    // Numbering then takes the moment itself.
    const now = new Date();
    const invoiceDate = dto.invoiceDate ? new Date(dto.invoiceDate) : await shopToday(this.prisma, shopId, now);

    // Exports, SEZ supplies and deemed exports (slice 9.3) have their own lines and the right kind of customer: an export
    // is to a buyer abroad (no GSTIN here), the others to a registered one; only an export has export details.
    let exportFields: ExportDetails = { exportCountry: null, exportPortCode: null, shippingBillNumber: null, shippingBillDate: null };
    if (invoiceType !== GstInvoiceType.REGULAR) {
      if (!dto.items?.length || dto.salesOrderId) {
        throw new BadRequestException(`An invoice for ${INVOICE_TYPE_LABEL[invoiceType].toLowerCase()} is made with its own lines, not from a sales order or a total`);
      }
      const registered = isValidGstin(customer.taxId?.trim().toUpperCase());
      if (isExport(invoiceType) && registered) {
        throw new BadRequestException(`${customer.customerName} has a GSTIN in India: an export is to a buyer abroad (a supply to an SEZ or a deemed export is to a registered buyer)`);
      }
      if (!isExport(invoiceType) && !registered) throw new BadRequestException(`${INVOICE_TYPE_LABEL[invoiceType]} needs the customer's GSTIN`);
      if (isExport(invoiceType) && dto.placeOfSupply) throw new BadRequestException("An export's place of supply is outside India (96); leave it out");
    }
    if (isExport(invoiceType)) {
      exportFields = exportDetails({ ...dto, exportCountry: dto.exportCountry ?? originalCountry }, invoiceDate);
      if (!exportFields.exportCountry) throw new BadRequestException('An export names its country of destination');
    } else if (dto.exportCountry || dto.exportPortCode || dto.shippingBillNumber || dto.shippingBillDate) {
      throw new BadRequestException('Only an export has a country of destination, a port and a shipping bill');
    }

    // B2.2: the sales person credited: as given, else the sales order's (below), else the customer's.
    const givenSalesPerson =
      dto.salesPersonId !== undefined ? ((await assignableNode(this.prisma, requireCompanyId(user), 'salesPerson', dto.salesPersonId)) ?? null) : undefined;

    // Its accounting dimensions (10.1b): the company's values, in use; they go on its income lines.
    const [dimensions] = await documentDimensions(this.prisma, requireCompanyId(user), [{ at: 'Dimensions', raw: dto.dimensions }]);

    // B3.1c: lines sent in another unit of their product (2 BOX at 600) work in the stock unit (24 at exactly 50).
    const sent = dto.items?.length ? await toStockLines(this.prisma, requireCompanyId(user), dto.items) : null;
    // B2.1c: lines sent (not copied from a sales order) take the suggested price where none is given.
    const pricing = sent && !dto.salesOrderId
      ? await this.linePricing.priceDocumentLines(user, { shopId, customerId: dto.customerId, date: invoiceDate }, sent.items)
      : undefined;

    return { shopId, customer, deliveryNote, givenPlace, overTheCounter, invoiceType, debitNote, clientTotal, now, invoiceDate, exportFields, givenSalesPerson, sent, pricing, dimensions, walkIn, dto };
  }

  /** The lines sent, priced and taxed by the server (create and preview). */
  private async sentLines(tx: Prisma.TransactionClient, prepared: Awaited<ReturnType<InvoicesService['prepareCreate']>>, pricesIncludeTax: boolean) {
    const { sent } = prepared;
    if (!sent) throw new BadRequestException('No invoice lines were sent');
    const built = await buildInvoiceLines(tx, {
      shopId: prepared.shopId,
      customerId: prepared.dto.customerId,
      items: sent.items,
      placeOfSupply: prepared.givenPlace,
      overTheCounter: prepared.overTheCounter,
      invoiceType: prepared.invoiceType,
      pricing: prepared.pricing,
      pricesIncludeTax,
    });
    return { ...built, rows: withEntries(built.rows, sent.entries) };
  }

  /**
   * `internal` is for other services, never the HTTP body: skip the credit limit (a late fee on debt already
   * owed), and run more work in the same transaction once the invoice is posted (it rolls back with it).
   */
  async create(
    user: RequestUser,
    dto: CreateInvoiceDto,
    internal?: { skipCreditLimit?: boolean; afterCreate?: (tx: Prisma.TransactionClient, invoice: { id: string; invoiceNumber: string; totalValue: Prisma.Decimal }) => Promise<void> },
  ) {
    // What was sent, before anything works on it: a repeat of the key is compared with this.
    const fingerprint = requestFingerprint(dto);
    const prepared = await this.prepareCreate(user, dto);
    const { shopId, customer, deliveryNote, givenPlace, overTheCounter, invoiceType, debitNote, clientTotal, now, invoiceDate, exportFields, givenSalesPerson, sent, dimensions, walkIn } = prepared;
    dto = prepared.dto;

    const idempotencyScope = user.companyId
      ? `company:${user.companyId}`
      : user.shopId
        ? `shop:${user.shopId}`
        : 'global';
    const idempotencyCacheKey = dto.idempotencyKey?.trim()
      ? `invoice:create:${dto.idempotencyKey.trim()}`
      : undefined;

    const { invoice, replayed, emailHeld } = await this.prisma.$transaction(async (tx) => {
      // A retry sent while the first request is still running waits for it, then replays its invoice.
      await lockIdempotencyKey(tx, idempotencyCacheKey, idempotencyScope);
      const existing = await tryGetIdempotentResult<{ invoiceId: string; fingerprint?: string }>(
        tx,
        idempotencyCacheKey,
        idempotencyScope,
      );
      assertSamePhoneRequest(existing, fingerprint);
      if (existing?.invoiceId) {
        const prior = await tx.invoiceHeader.findUnique({
          where: { id: existing.invoiceId },
          include: { customer: true, salesOrder: true, payments: true, items: { orderBy: { lineNo: 'asc' } } },
        });
        if (prior) return { invoice: prior, replayed: true, emailHeld: false };
      }

      // The lines and totals: the server's, from the lines sent or the sales order invoiced; only an invoice
      // with neither keeps the total the client gave (no lines, no GST).
      let rows: InvoiceLineRow[] = [];
      let totals: InvoiceTotals | null = null;
      let orderCurrency: string | null = null;
      let orderRate: Prisma.Decimal | null = null;
      let orderCreatedAt: Date | null = null;
      let orderSalesPersonId: string | null = null;
      let supplyType: GstSupplyType | null = null;
      let placeOfSupply: string | null = null;
      // MRP pricing: the company's basis for lines sent; an invoiced order keeps its own (below).
      let pricesIncludeTax = await companyPricesIncludeTax(tx, user.companyId);
      if (sent) ({ rows, totals, supplyType, placeOfSupply } = await this.sentLines(tx, prepared, pricesIncludeTax));
      if (dto.salesOrderId) {
        // Lock the order row so two concurrent invoice requests for the same
        // order run one after the other; the second then sees the first.
        await tx.$queryRaw`SELECT id FROM sales_order_header WHERE id = ${dto.salesOrderId}::uuid FOR UPDATE`;
        const so = await tx.salesOrderHeader.findUnique({
          where: { id: dto.salesOrderId },
          include: { invoices: { select: { id: true, status: true, deliveryNoteId: true } } },
        });
        if (!so) throw new NotFoundException('Sales order not found');
        if (so.shopId !== shopId) {
          throw new BadRequestException('Sales order belongs to a different shop');
        }
        if (
          so.status === SalesOrderStatus.CANCELLED ||
          so.status === SalesOrderStatus.DRAFT
        ) {
          throw new BadRequestException(
            'Cannot invoice a sales order that is DRAFT or CANCELLED',
          );
        }
        const live = so.invoices.filter((inv) => inv.status !== InvoiceStatus.VOID);
        if (deliveryNote) {
          // B3.5c: one invoice per delivered note, unless the order was invoiced as a whole.
          if (live.some((inv) => !inv.deliveryNoteId)) throw new ConflictException('This sales order has already been invoiced as a whole');
          if (live.some((inv) => inv.deliveryNoteId === deliveryNote.id)) throw new ConflictException(`${deliveryNote.dnNumber} has already been invoiced`);
        } else {
          if (live.length) {
            throw new ConflictException('This sales order has already been invoiced');
          }
          // B3.5c: an order delivered on delivery notes is invoiced note by note.
          if (await tx.deliveryNote.count({ where: { salesOrderId: so.id, status: DeliveryNoteStatus.POSTED } })) {
            throw new ConflictException('This order is delivered on delivery notes: invoice each delivered note');
          }
        }
        pricesIncludeTax = so.pricesIncludeTax;
        if (deliveryNote) {
          rows = await linesFromDeliveryNote(tx, deliveryNote.id);
          totals = totalsOf(rows);
        } else {
          // The invoice carries the order's lines, tax and discount (used by e-way bills and GST reports) and its total.
          rows = await linesFromSalesOrder(tx, so.id);
          totals = {
            totalValue: so.totalValue ? roundMoney(so.totalValue) : totalsOf(rows).totalValue,
            taxAmount: so.taxAmount,
            discountAmount: so.discountAmount,
            totalCgst: so.totalCgst,
            totalSgst: so.totalSgst,
            totalIgst: so.totalIgst,
            totalCess: so.totalCess,
          };
        }
        orderCurrency = so.currency;
        orderRate = so.fxRateUsed ?? null;
        orderCreatedAt = so.createdAt;
        orderSalesPersonId = so.salesPersonId;
        supplyType = so.gstSupplyType;
        // Supplied where the order is; an order from before places of supply were kept was taxed by GSTINs alone.
        const fromOrder = so.placeOfSupply ?? (await this.supplyOf(tx, shopId, dto.customerId, null, true)).placeOfSupply;
        if (givenPlace && givenPlace !== fromOrder) {
          throw new BadRequestException(`An invoice for a sales order is supplied where the order is (${formatPlaceOfSupply(fromOrder) ?? 'its shop'})`);
        }
        placeOfSupply = fromOrder;
      }
      if (totals && clientTotal && !clientTotal.eq(totals.totalValue)) {
        throw new BadRequestException(
          `The invoice total ${clientTotal.toFixed(2)} does not match its ${dto.salesOrderId ? "sales order's" : 'lines’'} total ${totals.totalValue.toFixed(2)}; leave the total out to use it`,
        );
      }
      const amounts = totals ?? { totalValue: clientTotal! };
      // An invoice is in the currency given, else its sales order's, else the tenant's base currency (the column
      // defaults to USD, which is wrong for an INR tenant). A foreign-currency one keeps its rate to the base
      // currency (see invoiceRate); without one the books keep it in the base currency.
      const base = await baseCurrencyForShop(tx, shopId);
      const givenCurrency = normalizeCurrencyCode(dto.currency);
      if (givenCurrency && orderCurrency && givenCurrency !== orderCurrency) throw new BadRequestException(`An invoice for a sales order is in the order's currency (${orderCurrency})`);
      const currency = givenCurrency ?? orderCurrency ?? base;
      let fxRateUsed: Prisma.Decimal | null = null;
      if (currency !== base) {
        if (debitNote) throw new BadRequestException(`Debit notes are in the base currency (${base})`);
        fxRateUsed = await this.invoiceRate(tx, {
          shopId,
          currency,
          invoiceDate,
          given: dto.exchangeRate,
          order: dto.salesOrderId ? { rate: orderRate, createdAt: orderCreatedAt! } : null,
        });
      }
      // Lines for a service over a period (6.4a): their revenue waits in Deferred Revenue and is recognized month by
      // month. Only on an invoice of its own lines, in the base currency, with the books active.
      const deferredRows = rows.filter((r) => r.serviceStartDate && r.serviceEndDate);
      let deferralCompany: string | null = null;
      if (deferredRows.length) {
        if (debitNote) throw new BadRequestException('A debit note cannot defer revenue over a service period');
        if (fxRateUsed) throw new BadRequestException('Revenue over a service period is deferred on invoices in the base currency for now');
        deferralCompany = await this.vouchers.activeCompany(tx, shopId);
        if (!deferralCompany) throw new BadRequestException('A service period defers revenue in the books: activate them first');
      }
      // Books active: refused if it takes the customer past their credit limit (unless an approver overrides).
      const credit = internal?.skipCreditLimit
        ? { overridden: false }
        : await this.terms.assertWithinCreditLimit(tx, {
            shopId,
            customerId: dto.customerId,
            // The limit is in the base currency.
            amount: toBase(amounts.totalValue, fxRateUsed ?? 1),
            override: dto.overrideCreditLimit,
            user,
          });

      const invoiceNumber =
        dto.invoiceNumber?.trim() ||
        (await this.numbers.nextConfiguredNumber(tx, {
          shopId,
          docType: debitNote ? 'DN' : 'INV',
          date: dto.invoiceDate ? invoiceDate : now,
        }));

      // The tax template the rules pick for it (in-state or out-of-state, as its GST was charged): its accounts take the tax.
      if (!supplyType) {
        ({ supplyType, placeOfSupply } = await this.supplyOf(tx, shopId, dto.customerId, givenPlace, overTheCounter));
      }
      const tax = await documentTaxTemplate(tx, shopId, { kind: 'SALES', partyGstin: customer.taxId, partyStateCode: placeOfSupply, supply: supplyType });
      // Zero-rated without IGST: under the shop's GSTIN's letter of undertaking for the date.
      const lut = underLut(invoiceType) ? await lutFor(tx, shopId, invoiceDate) : null;
      const header = await tx.invoiceHeader.create({
        data: {
          pricesIncludeTax,
          customFields: customFieldsInput(dto.customFields),
          invoiceNumber,
          invoiceDate,
          salesOrderId: dto.salesOrderId ?? null,
          deliveryNoteId: deliveryNote?.id ?? null,
          kind: debitNote ? InvoiceKind.DEBIT_NOTE : InvoiceKind.INVOICE,
          againstInvoiceId: debitNote ? dto.againstInvoiceId : null,
          customerId: dto.customerId,
          salesPersonId: givenSalesPerson !== undefined ? givenSalesPerson : (orderSalesPersonId ?? customer.salesPersonId ?? null),
          shopId,
          status: InvoiceStatus.ISSUED,
          ...amounts,
          currency,
          fxRateUsed,
          paidValue: new Prisma.Decimal(0),
          dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
          remarks: dto.remarks ?? null,
          ...walkIn,
          dimensions,
          taxTemplateId: tax.templateId,
          placeOfSupply,
          invoiceType,
          lutId: lut?.id ?? null,
          ...exportFields,
          createdById: user.id,
        },
        select: { id: true },
      });
      if (rows.length) await tx.invoiceItem.createMany({ data: rows.map((row) => ({ ...row, invoiceId: header.id })) });
      // Its payment schedule from its terms (named here, else the customer's, else the company's); the last
      // instalment is its due date unless one was given.
      const scheduledDue = await this.terms.applySchedule(tx, {
        shopId,
        partyType: GlPartyType.CUSTOMER,
        partyId: dto.customerId,
        documentType: PaymentAllocationDocType.INVOICE,
        documentId: header.id,
        documentDate: invoiceDate,
        total: amounts.totalValue,
        templateId: dto.paymentTermsTemplateId,
      });
      if (scheduledDue && !dto.dueDate) await tx.invoiceHeader.update({ where: { id: header.id }, data: { dueDate: scheduledDue } });
      const invoice = await tx.invoiceHeader.findUniqueOrThrow({
        where: { id: header.id },
        include: { customer: true, salesOrder: true, payments: true, items: { orderBy: { lineNo: 'asc' } } },
      });
      await this.outbox?.emit(tx, invoiceCreatedEvent(invoice, requireCompanyId(user), 'INVOICE'));

      // Books active: Dr Debtors (customer) / Cr Output GST on its tax template's accounts / Cr Sales, on the invoice date.
      // A service line's value goes to Deferred Revenue instead.
      await this.vouchers.post(tx, {
        shopId: invoice.shopId,
        sourceType: 'INVOICE',
        sourceId: invoice.id,
        sourceEvent: 'POST',
        postingDate: invoice.invoiceDate,
        reference: invoice.invoiceNumber,
        description: `${invoice.kind === InvoiceKind.DEBIT_NOTE ? 'Debit note' : 'Invoice'} ${invoice.invoiceNumber}`,
        createdById: user.id,
        // In the base currency: a foreign-currency invoice's amounts at its rate.
        lines: async () =>
          linesInBase(
            invoiceLines(invoice, await invoiceGst(tx, invoice), tax.accounts, deferredRows.map((r) => r.taxableValue)),
            documentRate(invoice),
          ),
      });
      if (deferralCompany) {
        // Each service line's schedule: recognized into Sales month by month over its service period.
        const itemOf = new Map(invoice.items.map((item) => [item.lineNo, item]));
        await this.deferred.createForDocument(tx, {
          companyId: deferralCompany,
          kind: DeferredKind.REVENUE,
          documentType: PaymentAllocationDocType.INVOICE,
          documentId: invoice.id,
          documentNumber: invoice.invoiceNumber,
          shopId: invoice.shopId,
          recognizeKey: 'sales',
          deferredKey: 'deferred_revenue',
          createdById: user.id,
          lines: deferredRows.map((r) => ({ itemId: itemOf.get(r.lineNo)!.id, description: r.description, amount: r.taxableValue, start: r.serviceStartDate!, end: r.serviceEndDate!, dimensions })),
        });
      }
      // B2B under a GSTIN with e-invoicing on: its IRN is asked for once this commits, and its email waits for the IRN.
      const einvoice = await this.einvoices.requestInTx(tx, { documentType: invoiceEinvoiceType(invoice.kind), documentId: invoice.id, userId: user.id, holdEmail: true });
      if (internal?.afterCreate) await internal.afterCreate(tx, invoice);

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'INVOICE',
          entityId: invoice.id,
          newValues: {
            invoiceNumber: invoice.invoiceNumber,
            customerId: invoice.customerId,
            totalValue: invoice.totalValue.toString(),
            salesOrderId: invoice.salesOrderId,
            ...(credit.overridden ? { creditLimitOverridden: true } : {}),
          },
        },
        tx,
      );

      await trySetIdempotentResult(
        tx,
        idempotencyCacheKey,
        { invoiceId: invoice.id, fingerprint },
        user.id,
        idempotencyScope,
      );

      return { invoice, replayed: false, emailHeld: Boolean(einvoice) };
    });

    // A replayed create already emailed the customer the first time; one waiting for its IRN is emailed by the
    // e-invoice worker once the IRN is generated.
    if (!replayed && !emailHeld) {
      await this.autoSendInvoiceCreatedEmail(user, invoice).catch(() => undefined);
      await this.documentWhatsApp?.queueAuto(user.id, 'invoice', invoice.id);
    }
    return invoice;
  }

  /**
   * The invoice-created email held back until the invoice's IRN was generated (e-invoicing): sent now, on behalf of
   * the user who created the invoice, unless the invoice has been voided meanwhile.
   */
  async sendCreatedEmailAfterIrn(invoiceId: string, actorId: string) {
    const invoice = await this.prisma.invoiceHeader.findUnique({ where: { id: invoiceId }, include: { customer: true } });
    if (!invoice || invoice.status === InvoiceStatus.VOID) return;
    await this.autoSendInvoiceCreatedEmail({ id: actorId } as RequestUser, invoice);
    await this.documentWhatsApp?.queueAuto(actorId, 'invoice', invoice.id);
  }

  async sendToCustomer(user: RequestUser, id: string, options?: DocumentSendOptions) {
    const invoice = await this.get(user, id);
    const recipient = documentRecipient(
      invoice.customer.email,
      options,
      `Customer email is missing for "${invoice.customer.customerName}". Add an email on the customer record and try again.`,
    );

    const shop = await this.prisma.shop.findUnique({
      where: { id: invoice.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) {
      throw new BadRequestException('Shop not linked to a company');
    }

    const content = this.buildInvoiceEmailContent(invoice, shop.company?.companyName ?? 'Company');
    const defaults = invoiceCreatedDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      invoice.shopId,
      'invoice_created',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('Invoice email notifications are disabled in settings.');
    }

    const trigger = options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL;
    return this.documentEmail.sendInvoiceEmail(user, {
      ...sendExtras(options, { customerId: invoice.customerId }),
      invoiceId: id,
      companyId: shop.companyId,
      shopId: invoice.shopId,
      recipient,
      content,
      prepared,
      documentNumber: invoice.invoiceNumber,
      trigger,
    });
  }

  private buildInvoiceEmailContent(
    invoice: {
      invoiceNumber: string;
      invoiceDate: Date;
      dueDate: Date | null;
      totalValue: Prisma.Decimal;
      customer: { customerName: string };
    },
    companyName: string,
  ): InvoiceCreatedEmailContent {
    return {
      customerName: invoice.customer.customerName,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: formatEmailDate(invoice.invoiceDate),
      dueDate: formatEmailDate(invoice.dueDate),
      totalAmount: formatEmailMoney(invoice.totalValue),
      companyName,
    };
  }

  private async autoSendInvoiceCreatedEmail(
    user: RequestUser,
    invoice: {
      id: string;
      shopId: string;
      invoiceNumber: string;
      invoiceDate: Date;
      dueDate: Date | null;
      totalValue: Prisma.Decimal;
      customer: { customerName: string; email: string | null };
    },
  ) {
    const recipient = invoice.customer.email?.trim();
    if (!recipient) return;

    const shop = await this.prisma.shop.findUnique({
      where: { id: invoice.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) return;

    const content = this.buildInvoiceEmailContent(invoice, shop.company?.companyName ?? 'Company');
    const defaults = invoiceCreatedDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      invoice.shopId,
      'invoice_created',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) return;

    await this.documentEmail.sendInvoiceEmail(user, {
      invoiceId: invoice.id,
      companyId: shop.companyId,
      shopId: invoice.shopId,
      recipient,
      content,
      prepared,
      documentNumber: invoice.invoiceNumber,
      trigger: DocumentEmailTrigger.AUTO,
    });
  }

  /**
   * An export's port and shipping bill (or country), added or corrected once customs give them (slice 9.3). They are
   * what GSTR-1 table 6A reports; nothing in the books changes. Fields left out stay as they are; an empty one clears.
   */
  async updateExportDetails(user: RequestUser, id: string, dto: ExportDetailsDto) {
    // Read and written under the invoice's row lock: two edits at once each keep the other's change.
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invoice_header WHERE id = ${id}::uuid FOR UPDATE`;
      await this.writeExportDetails(tx, user, id, dto);
    });
    return this.get(user, id);
  }

  private async writeExportDetails(tx: Prisma.TransactionClient, user: RequestUser, id: string, dto: ExportDetailsDto) {
    const invoice = await tx.invoiceHeader.findUnique({
      where: { id },
      select: { id: true, shopId: true, invoiceNumber: true, invoiceDate: true, status: true, invoiceType: true, exportCountry: true, exportPortCode: true, shippingBillNumber: true, shippingBillDate: true },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    assertShopScope(user, invoice.shopId);
    if (!isExport(invoice.invoiceType)) throw new BadRequestException(`${invoice.invoiceNumber} is not an export`);
    if (invoice.status === InvoiceStatus.VOID || invoice.status === InvoiceStatus.DRAFT) throw new BadRequestException(`${invoice.invoiceNumber} is ${invoice.status.toLowerCase()}`);
    const pick = (given: string | undefined, current: string | null) => (given === undefined ? current : given);
    const next = exportDetails(
      {
        exportCountry: pick(dto.exportCountry, invoice.exportCountry),
        exportPortCode: pick(dto.exportPortCode, invoice.exportPortCode),
        shippingBillNumber: pick(dto.shippingBillNumber, invoice.shippingBillNumber),
        shippingBillDate: pick(dto.shippingBillDate, invoice.shippingBillDate ? invoice.shippingBillDate.toISOString().slice(0, 10) : null),
      },
      invoice.invoiceDate,
    );
    if (!next.exportCountry) throw new BadRequestException('An export names its country of destination');
    await tx.invoiceHeader.update({ where: { id }, data: { ...next, updatedById: user.id } });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'INVOICE_EXPORT_DETAILS',
      entityId: id,
      oldValues: { exportCountry: invoice.exportCountry, exportPortCode: invoice.exportPortCode, shippingBillNumber: invoice.shippingBillNumber, shippingBillDate: invoice.shippingBillDate?.toISOString().slice(0, 10) ?? null },
      newValues: { ...next, shippingBillDate: next.shippingBillDate?.toISOString().slice(0, 10) ?? null },
    }, tx);
  }

  async get(user: RequestUser, id: string) {
    const invoice = await this.prisma.invoiceHeader.findUnique({
      where: { id },
      include: {
        customer: true,
        salesOrder: true,
        payments: true,
        items: { orderBy: { lineNo: 'asc' } },
        // The invoice page's cross-links (apps plan S11a).
        creditNotes: { select: { id: true, creditNumber: true, creditDate: true, amount: true, appliedAmt: true, status: true, refunds: { select: { amount: true } } }, orderBy: { creditDate: 'asc' } },
        ewayBills: { select: { id: true, ewayBillNumber: true, status: true, validUpto: true }, orderBy: { createdAt: 'asc' } },
        debitNotes: { select: { id: true, invoiceNumber: true, invoiceDate: true, totalValue: true, status: true }, orderBy: { invoiceDate: 'asc' } },
        againstInvoice: { select: { id: true, invoiceNumber: true } },
        lut: { select: { id: true, referenceNumber: true, financialYear: true } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    assertShopScope(user, invoice.shopId);
    await this.subscriptions.assertFeatureForShop(invoice.shopId, 'invoices');
    // Its e-invoice (IRN), when it has one or one was asked for.
    const einvoice = await this.prisma.einvoiceDocument.findUnique({
      where: { documentType_documentId: { documentType: invoiceEinvoiceType(invoice.kind), documentId: invoice.id } },
      select: EINVOICE_SUMMARY_SELECT,
    });
    // A plain till bill keeps no lines of its own: its order's are the bill's. `items` stays as saved.
    const billLines = !invoice.items?.length && invoice.salesOrderId ? await linesFromSalesOrder(this.prisma as unknown as Prisma.TransactionClient, invoice.salesOrderId) : undefined;
    // Of each credit note's used credit, what was handed back in money rather than set against a bill.
    const creditNotes = invoice.creditNotes?.map(({ refunds, ...note }) => ({ ...note, handedBack: (refunds ?? []).reduce((sum, refund) => sum.add(refund.amount), new Prisma.Decimal(0)) }));
    return { ...invoice, ...(creditNotes ? { creditNotes } : {}), ...(billLines ? { billLines } : {}), einvoice };
  }

  /**
   * Void an issued invoice that nothing has settled. The invoice is kept with
   * status VOID and the reason; its sales order can then be invoiced again.
   * An invoice that has been paid or credited is corrected with a credit note
   * instead, and one with a live e-way bill needs that cancelled first.
   */
  async voidInvoice(user: RequestUser, id: string, dto: VoidInvoiceDto) {
    const reason = dto.reason.trim();
    if (reason.length < 3) throw new BadRequestException('A reason of at least 3 characters is required');

    return this.prisma.$transaction(async (tx) => {
      const invoice = await tx.invoiceHeader.findUnique({ where: { id } });
      if (!invoice) throw new NotFoundException('Invoice not found');
      assertShopScope(user, invoice.shopId);
      await this.subscriptions.assertFeatureForShop(invoice.shopId, 'invoices');

      if (invoice.status === InvoiceStatus.VOID) throw new ConflictException('Invoice is already void');
      if (invoice.status !== InvoiceStatus.ISSUED || !asMoney(invoice.paidValue).eq(0) || !asMoney(invoice.creditedValue).eq(0)) {
        throw new BadRequestException('Only an unpaid, uncredited invoice can be voided; issue a credit note instead');
      }
      const [liveEwayBills, liveCreditNotes] = await Promise.all([
        tx.ewayBill.count({ where: { invoiceId: id, status: EwayBillStatus.GENERATED } }),
        tx.creditNote.count({ where: { invoiceId: id, status: { not: CreditNoteStatus.VOID } } }),
      ]);
      if (liveEwayBills > 0) throw new BadRequestException('Cancel the invoice\'s e-way bill before voiding it');
      if (liveCreditNotes > 0) throw new BadRequestException('The invoice has credit notes; it cannot be voided');
      // A bank has advanced money against it (accounting roadmap 7.4).
      const pledged = await tx.invoiceDiscountingInvoice.findUnique({ where: { liveInvoiceId: id }, select: { discounting: { select: { discountingNumber: true } } } });
      if (pledged) throw new BadRequestException(`The invoice is pledged in invoice discounting ${pledged.discounting.discountingNumber}: settle or cancel that first`);
      // A live IRN must be cancelled first; a pending or failed e-invoice request is withdrawn with the invoice.
      await this.einvoices.beforeVoid(tx, invoiceEinvoiceType(invoice.kind), id, user.id);

      // Guarded on the state just checked, so a payment that lands meanwhile
      // makes this fail instead of voiding a paid invoice.
      const voided = await tx.invoiceHeader.updateMany({
        where: { id, status: InvoiceStatus.ISSUED, paidValue: invoice.paidValue, creditedValue: invoice.creditedValue },
        data: { status: InvoiceStatus.VOID, voidedAt: new Date(), voidedById: user.id, voidReason: reason, updatedById: user.id },
      });
      if (voided.count === 0) throw new ConflictException('Invoice changed while voiding; refresh and retry');

      // Books active: the invoice's voucher is reversed (dated today); an invoice from before the books is undone
      // against the opening balance instead.
      await this.vouchers.reverseOrMirror(tx, {
        shopId: invoice.shopId,
        sourceType: 'INVOICE',
        sourceId: invoice.id,
        originalEvent: 'POST',
        event: 'VOID',
        reference: invoice.invoiceNumber,
        description: `Invoice ${invoice.invoiceNumber} voided: ${reason}`.slice(0, 500),
        createdById: user.id,
        lines: async () => linesInBase(invoiceLines(invoice, await invoiceGst(tx, invoice), await templateAccounts(tx, invoice.taxTemplateId)), documentRate(invoice)),
      });
      // Its deferred revenue (6.4a): what was recognized is reversed today, the months still to come cancelled.
      await this.deferred.cancelForDocument(tx, PaymentAllocationDocType.INVOICE, invoice.id, undefined, user.id);
      const requestsCancelled = await cancelOpenPaymentRequests(tx, invoice.id);

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'INVOICE',
          entityId: id,
          oldValues: { status: invoice.status },
          newValues: { status: InvoiceStatus.VOID, invoiceNumber: invoice.invoiceNumber, reason, ...(requestsCancelled ? { paymentRequestsCancelled: requestsCancelled } : {}) },
        },
        tx,
      );

      return tx.invoiceHeader.findUniqueOrThrow({
        where: { id },
        include: { customer: true, salesOrder: true, payments: true, items: { orderBy: { lineNo: 'asc' } } },
      });
    });
  }
}
