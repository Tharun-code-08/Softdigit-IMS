import { SerialNumbersService } from '../serials/serial-numbers.service';
import { companyPricesIncludeTax } from '../../common/gst/prices-include-tax';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { assignableNode } from '../crm-groups/crm-nodes';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DocumentWhatsAppService } from '../whatsapp-business/document-whatsapp.service';
import {
  AuditAction,
  CostingMethod,
  DocumentEmailTrigger,
  FulfillmentStatus,
  GstSupplyType,
  Prisma,
  SalesOrderStatus,
  TransactionType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, shopListWhere } from '../../common/utils/shop-scope';
import { asMoney, roundMoney } from '../../common/utils/money';
import { baseCurrencyForShop, normalizeCurrencyCode } from '../../common/utils/base-currency';
import { formatPlaceOfSupply } from '../../common/utils/gst-states';
import { parsePlaceOfSupply, placeOfSupplyFor, shopGstStateCode, supplyTypeFor } from '../../common/utils/place-of-supply';
import { computeSalesOrderLineTotals, forLine, onSupplySide, productGstRateToLinePercents } from '../../common/utils/sales-order-gst';
import { asOf, assertAsOf, recordChanged, unmodifiedSince } from '../../common/utils/record-version';
import { itemTaxFor, loadHsnRates } from '../../common/tax/item-tax';
import { exactUnitRate, toStockLines } from '../units/unit-conversion';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { customersByPhone, searchTerm } from '../../common/utils/list-search';
import { AuditService } from '../audit/audit.service';
import { SO_LINE_ORDER } from './line-order';
import { DocumentNumberService } from '../stock/document-number.service';
import { StockReservationsService } from '../stock/stock-reservations.service';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { LowStockService } from '../stock/low-stock.service';
import { StockService } from '../stock/stock.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { LEDGER_PORT, type LedgerPort } from '../../common/ledger-port/ledger-port';
import { stockValuesByCategory } from '../../common/ledger-port/stock-category';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { tryGetIdempotentResult, trySetIdempotentResult, assertSamePhoneRequest, requestFingerprint } from '../../common/utils/idempotency';
import { shopToday } from '../../common/utils/tenant-today';
import { CreateSalesOrderDto, CreateSalesOrderItemDto } from './dto/create-sales-order.dto';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto';
import { SubscriptionService } from '../billing/subscription.service';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { salesOrderCustomerDefaults } from '../email-notifications/email-notifications.outbound';
import type { SalesOrderCustomerEmailContent } from '../../common/mail/transactional-email.templates';
import { formatEmailDate, formatEmailMoney } from '../../common/mail/email-formatters';
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { DocumentEmailService } from '../document-email/document-email.service';
import { customFieldsInput } from '../../common/config/custom-field-values';
import { withCustomFieldFilter } from '../../common/config/custom-field-values';
import { assertEntryDecimals } from '../../common/utils/entry-decimals';
import { NO_PRICING, pricingColumns, storedPricing, type LinePricing } from '../pricing/line-pricing';
import { LinePricingService } from '../pricing/line-pricing.service';

export type SalesOrderListQuery = {
  cf?: string;
  shop_id?: string;
  status?: SalesOrderStatus;
  customer_id?: string;
  search?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
  take?: number;
};

const ORDER_CHANGED = 'This order was changed in the meantime. Load it again.';

@Injectable()
export class SalesOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly valuation: StockValuationService,
    private readonly subscriptions: SubscriptionService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly documentEmail: DocumentEmailService,
    @Inject(LEDGER_PORT) private readonly ledger: LedgerPort,
    private readonly linePricing: LinePricingService,
    private readonly reservations: StockReservationsService,
    private readonly modules: ModuleAccessService,
    /** B3.7b: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
    /** Customer documents on the workspace's own WhatsApp number; absent in hand-built unit tests. */
    @Optional() private readonly documentWhatsApp?: DocumentWhatsAppService,
    /** Absent in hand-built unit tests. */
    @Optional() private readonly lowStock?: LowStockService,
  ) {}

  async list(user: RequestUser, query: SalesOrderListQuery = {}) {
    const take = clampTake(query.take);
    if (query.shop_id) assertShopScope(user, query.shop_id);

    const where: Prisma.SalesOrderHeaderWhereInput = {
      shop: shopListWhere(user),
      ...(query.shop_id ? { shopId: query.shop_id } : {}),
    };
    if (query.status) where.status = query.status;
    if (query.customer_id) where.customerId = query.customer_id;
    const search = searchTerm(query.search);
    if (search) {
      const byPhone = await customersByPhone(this.prisma, user, search);
      where.OR = [
        { soNumber: { contains: search, mode: 'insensitive' } },
        { customer: { customerName: { contains: search, mode: 'insensitive' } } },
        ...(byPhone.length ? [{ customerId: { in: byPhone } }] : []),
      ];
    }
    if (query.date_from || query.date_to) {
      where.orderDate = {};
      if (query.date_from) where.orderDate.gte = new Date(query.date_from);
      if (query.date_to) where.orderDate.lte = new Date(query.date_to);
    }

    const rows = await this.prisma.salesOrderHeader.findMany({
      where: withCustomFieldFilter(where, query.cf) as Prisma.SalesOrderHeaderWhereInput,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      // id is the unique tiebreaker that keeps cursor paging stable.
      orderBy: [{ orderDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: {
        customFields: true,
        id: true,
        soNumber: true,
        orderDate: true,
        expectedDate: true,
        status: true,
        totalValue: true,
        remarks: true,
        shopId: true,
        customerId: true,
        customer: { select: { id: true, customerCode: true, customerName: true } },
        shop: { select: { id: true, shopName: true, shopNumber: true } },
      },
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items, meta };
  }

  /**
   * Compute per-line monetary fields with tax + discount support:
   *   subTotal   = qty * unitPrice
   *   taxAmount  = (subTotal - discountAmount) * taxRate
   *   lineValue  = subTotal - discountAmount + taxAmount
   *
   * Header total is the sum of line values, plus header-level discount/tax
   * which the caller can stamp separately. We round each money sub-result so
   * the persisted decimals match what was displayed to the user.
   */
  private async resolveSupplyType(
    shopId: string,
    customerId: string,
    given: { placeOfSupply?: string | null; supplyType?: GstSupplyType; gstinsOnly?: boolean },
  ): Promise<{ supplyType: GstSupplyType; placeOfSupply: string | null }> {
    const [shop, customer] = await Promise.all([
      this.prisma.shop.findUnique({ where: { id: shopId }, select: { taxId: true, gstRegistration: { select: { stateCode: true } } } }),
      this.prisma.customer.findUnique({ where: { id: customerId }, select: { taxId: true, state: true } }),
    ]);
    // Supplied where it is given, else to the customer's GSTIN state, else the state in their address, else the shop's.
    // (An order from before places of supply were kept was taxed by GSTINs alone: the over-the-counter rule.)
    const shopState = shopGstStateCode(shop);
    const placeOfSupply = placeOfSupplyFor({ given: given.placeOfSupply, customer, shopState, overTheCounter: given.gstinsOnly });
    const derived = supplyTypeFor(shopState, placeOfSupply);
    if (given.placeOfSupply && given.supplyType && given.supplyType !== derived) {
      throw new BadRequestException(
        `Supplied to ${formatPlaceOfSupply(placeOfSupply)}, this is ${derived === GstSupplyType.INTER_STATE ? 'an out-of-state (IGST)' : 'an in-state (CGST + SGST)'} supply`,
      );
    }
    // A supply type given without a place of supply is kept as it is (earlier clients chose it from GSTINs).
    return { placeOfSupply, supplyType: given.placeOfSupply ? derived : (given.supplyType ?? derived) };
  }

  /**
   * B3.1c: the lines in the stock unit's terms (2 BOX at 600 is 24 at exactly 50), and what each was entered
   * as. Pricing, cess per unit and the totals then work in the stock unit; a line without a unit is in it.
   */
  private stockItems<T extends { productId: string; quantity: number; uom?: string; unitPrice: number }>(user: RequestUser, items: T[]) {
    return toStockLines(this.prisma, requireCompanyId(user), items);
  }

  /** `pricing`: each line's rate and pricing columns (B2.1c); none for lines kept from elsewhere. */
  private computeLineTotals(
    items: CreateSalesOrderItemDto[] | undefined,
    supplyType: GstSupplyType,
    pricing: LinePricing[] = [],
    /** MRP pricing: the line prices include GST (the order's own basis, fixed when it was made). */
    pricesIncludeTax = false,
  ) {
    let total = new Prisma.Decimal(0);
    let totalDiscount = new Prisma.Decimal(0);
    let totalTax = new Prisma.Decimal(0);
    let subtotalBeforeTax = new Prisma.Decimal(0);
    let totalCgst = new Prisma.Decimal(0);
    let totalSgst = new Prisma.Decimal(0);
    let totalIgst = new Prisma.Decimal(0);
    let totalCess = new Prisma.Decimal(0);

    const lines = (items ?? []).map((item, i) => {
      const { unitPrice: priced, ...columns } = pricing[i] ?? { unitPrice: null, ...NO_PRICING };
      const computed = computeSalesOrderLineTotals({ ...item, unitPrice: priced ?? item.unitPrice, supplyType, pricesIncludeTax }, supplyType);
      total = total.add(computed.lineValue);
      totalDiscount = totalDiscount.add(computed.discountAmount);
      totalTax = totalTax.add(computed.taxAmount);
      subtotalBeforeTax = subtotalBeforeTax.add(computed.taxable);
      totalCgst = totalCgst.add(computed.cgstAmount);
      totalSgst = totalSgst.add(computed.sgstAmount);
      totalIgst = totalIgst.add(computed.igstAmount);
      totalCess = totalCess.add(computed.cessAmount);
      return {
        productId: item.productId,
        quantity: computed.quantity,
        uom: item.uom ?? 'UNIT',
        unitPrice: computed.unitPrice,
        discountAmount: computed.discountAmount,
        cgstRate: computed.cgstRate,
        sgstRate: computed.sgstRate,
        igstRate: computed.igstRate,
        taxRate: computed.taxRate,
        taxAmount: computed.taxAmount,
        cgstAmount: computed.cgstAmount,
        sgstAmount: computed.sgstAmount,
        igstAmount: computed.igstAmount,
        cessRate: computed.cessRate,
        cessPerUnit: computed.cessPerUnit,
        cessAmount: computed.cessAmount,
        lineValue: computed.lineValue,
        ...pricingColumns(columns),
      };
    });

    return {
      lines,
      total: roundMoney(total),
      totalDiscount: roundMoney(totalDiscount),
      totalTax: roundMoney(totalTax),
      subtotalBeforeTax: roundMoney(subtotalBeforeTax),
      totalCgst: roundMoney(totalCgst),
      totalSgst: roundMoney(totalSgst),
      totalIgst: roundMoney(totalIgst),
      totalCess: roundMoney(totalCess),
      supplyType,
    };
  }

  /**
   * A sales order as it would be created, without saving it (mobile 3.2, A16): its lines at the server's prices with
   * GST and its totals, worked out by the same code as create.
   */
  async preview(user: RequestUser, dto: CreateSalesOrderDto) {
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    assertShopScope(user, shopId);
    await this.subscriptions.assertFeatureForShop(shopId, 'sales_orders');
    return this.previewOf(shopId, await this.workOut(user, dto, shopId));
  }

  /** What a preview answers, of a new order and of a changed draft. */
  private async previewOf(
    shopId: string,
    w: { orderDate: Date; placeOfSupply: string | null; pricesIncludeTax: boolean } & ReturnType<SalesOrdersService['computeLineTotals']>,
  ) {
    const products = await this.prisma.product.findMany({ where: { id: { in: [...new Set(w.lines.map((l) => l.productId))] } }, select: { id: true, productCode: true, description: true } });
    const productOf = new Map(products.map((p) => [p.id, p]));
    return {
      shopId,
      orderDate: w.orderDate,
      supplyType: w.supplyType,
      placeOfSupply: w.placeOfSupply,
      pricesIncludeTax: w.pricesIncludeTax,
      lines: w.lines.map((line, index) => ({
        lineNo: index + 1,
        ...line,
        productCode: productOf.get(line.productId)?.productCode ?? null,
        description: productOf.get(line.productId)?.description ?? null,
        // As a percentage (18), like invoice previews; taxRate is stored as a fraction (0.18).
        gstRate: new Prisma.Decimal(line.cgstRate).add(line.sgstRate).add(line.igstRate).toNumber(),
        taxableValue: roundMoney(asMoney(line.lineValue).sub(line.taxAmount)),
      })),
      totals: {
        totalValue: w.total,
        taxableValue: w.subtotalBeforeTax,
        totalCgst: w.totalCgst,
        totalSgst: w.totalSgst,
        totalIgst: w.totalIgst,
        totalCess: w.totalCess,
        discountAmount: w.totalDiscount,
      },
    };
  }

  /** The customer, sales person, supply, lines at the server's prices with GST, and totals (create and preview). */
  private async workOut(user: RequestUser, dto: CreateSalesOrderDto, shopId: string) {
    let customerSalesPersonId: string | null = null;
    if (dto.customerId) {
      const customer = await this.prisma.customer.findUnique({ where: { id: dto.customerId } });
      if (!customer || customer.shopId !== shopId) {
        throw new BadRequestException('Customer must belong to the selected shop');
      }
      customerSalesPersonId = customer.salesPersonId;
    }
    // B2.2: the sales person credited: as given, else the customer's.
    const salesPersonId =
      dto.salesPersonId !== undefined ? ((await assignableNode(this.prisma, requireCompanyId(user), 'salesPerson', dto.salesPersonId)) ?? null) : customerSalesPersonId;

    // Undated: today in the shop's own calendar, numbered by the moment itself.
    const now = new Date();
    const orderDate = dto.orderDate ? new Date(dto.orderDate) : await shopToday(this.prisma, shopId, now);
    const { supplyType, placeOfSupply } = await this.resolveSupplyType(shopId, dto.customerId, {
      placeOfSupply: parsePlaceOfSupply(dto.placeOfSupply),
      supplyType: dto.gstSupplyType,
    });
    const { items: sentLines, entries } = await this.stockItems(user, dto.items ?? []);
    // Mobile 3.2: a line sent with no GST rate at all takes its product's (the HSN code's, else its own), as invoice
    // lines do; the website sends the rates it shows, which are kept.
    const stockLines = await this.withProductGst(requireCompanyId(user), sentLines, supplyType);
    // New orders take the company's pricing basis (MRP-inclusive unless switched off) and keep it.
    const pricesIncludeTax = await companyPricesIncludeTax(this.prisma, user.companyId);
    const {
      lines,
      total,
      totalDiscount,
      totalTax,
      subtotalBeforeTax,
      totalCgst,
      totalSgst,
      totalIgst,
      totalCess,
    } = this.computeLineTotals(
      stockLines,
      supplyType,
      await this.linePricing.priceDocumentLines(user, { shopId, customerId: dto.customerId ?? null, date: orderDate }, stockLines),
      pricesIncludeTax,
    );
    return { salesPersonId, now, orderDate, supplyType, placeOfSupply, entries, pricesIncludeTax, lines, total, totalDiscount, totalTax, subtotalBeforeTax, totalCgst, totalSgst, totalIgst, totalCess };
  }

  /**
   * A quotation's lines as sales-order lines (quotation → order): prices kept as quoted, GST and cess from each
   * product for the customer's place of supply, on the company's pricing basis, as a new order works them out.
   * Quotations carry no GST of their own, and an order's invoice is taxed at the order's own rates.
   */
  async taxQuotedLines(user: RequestUser, shopId: string, customerId: string, items: CreateSalesOrderItemDto[]) {
    const { supplyType, placeOfSupply } = await this.resolveSupplyType(shopId, customerId, {});
    const taxed = await this.withProductGst(requireCompanyId(user), items, supplyType);
    const pricesIncludeTax = await companyPricesIncludeTax(this.prisma, user.companyId);
    return { placeOfSupply, pricesIncludeTax, ...this.computeLineTotals(taxed, supplyType, [], pricesIncludeTax) };
  }

  /** Lines with none of taxRate, cgstRate, sgstRate or igstRate take their product's GST and cess. */
  private async withProductGst(companyId: string, items: CreateSalesOrderItemDto[], supplyType: GstSupplyType): Promise<CreateSalesOrderItemDto[]> {
    const untaxed = items.filter((i) => i.taxRate == null && i.cgstRate == null && i.sgstRate == null && i.igstRate == null);
    if (!untaxed.length) return items;
    const products = await this.prisma.product.findMany({ where: { id: { in: [...new Set(untaxed.map((i) => i.productId))] } }, select: { id: true, hsnCode: true, gstRate: true } });
    const productOf = new Map(products.map((p) => [p.id, p]));
    const hsnRates = await loadHsnRates(this.prisma, companyId);
    return items.map((item, index) => {
      if (!untaxed.includes(item)) return item;
      const product = productOf.get(item.productId);
      const tax = itemTaxFor(hsnRates, { hsnCode: product?.hsnCode ?? null, productRate: product?.gstRate ?? null });
      const gst = forLine(`Line ${index + 1}`, () => productGstRateToLinePercents(Number(tax.gstRate), supplyType));
      return {
        ...item,
        cgstRate: gst.cgstPercent,
        sgstRate: gst.sgstPercent,
        igstRate: gst.igstPercent,
        ...(item.cessRate == null && item.cessPerUnit == null ? { cessRate: Number(tax.cessRate), cessPerUnit: Number(tax.cessPerUnit) } : {}),
      };
    });
  }

  async create(user: RequestUser, dto: CreateSalesOrderDto) {
    // What was sent, before anything works on it: a repeat of the key is compared with this.
    const fingerprint = requestFingerprint(dto);
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    assertShopScope(user, shopId);
    await this.subscriptions.assertFeatureForShop(shopId, 'sales_orders');

    const {
      salesPersonId,
      now,
      orderDate,
      supplyType,
      placeOfSupply,
      entries,
      pricesIncludeTax,
      lines,
      total,
      totalDiscount,
      totalTax,
      subtotalBeforeTax,
      totalCgst,
      totalSgst,
      totalIgst,
      totalCess,
    } = await this.workOut(user, dto, shopId);

    // Same idempotency contract as PO create: a retried request (or an agent
    // task step re-run) returns the already-created SO instead of a duplicate.
    const idempotencyScope = user.companyId
      ? `company:${user.companyId}`
      : user.shopId
        ? `shop:${user.shopId}`
        : 'global';
    const idempotencyCacheKey = dto.idempotencyKey?.trim()
      ? `so:create:${dto.idempotencyKey.trim()}`
      : undefined;

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const existing = await tryGetIdempotentResult<{ soId: string; fingerprint?: string }>(
        tx,
        idempotencyCacheKey,
        idempotencyScope,
      );
      assertSamePhoneRequest(existing, fingerprint);
      if (existing?.soId) {
        const prior = await tx.salesOrderHeader.findUnique({
          where: { id: existing.soId },
          include: { customer: true, items: { include: { product: true }, orderBy: SO_LINE_ORDER } },
        });
        if (prior) return prior;
      }

      const soNumber = await this.numbers.nextConfiguredShopScopedNumber(tx, {
        shopId,
        docType: 'SO',
        date: dto.orderDate ? orderDate : now,
      });

      // Explicit currency: the column defaults to USD, which is wrong for an INR tenant.
      const currency = normalizeCurrencyCode(dto.currency) ?? (await baseCurrencyForShop(tx, shopId));
      const created = await tx.salesOrderHeader.create({
        data: {
          pricesIncludeTax,
          customFields: customFieldsInput(dto.customFields),
          soNumber,
          orderDate,
          expectedDate: dto.expectedDate ? new Date(dto.expectedDate) : null,
          customerId: dto.customerId,
          salesPersonId,
          shopId,
          status: SalesOrderStatus.DRAFT,
          fulfillmentStatus: FulfillmentStatus.NONE,
          remarks: dto.remarks ?? null,
          currency,
          fxRateUsed: dto.fxRateUsed != null ? new Prisma.Decimal(dto.fxRateUsed) : null,
          discountAmount: totalDiscount,
          taxAmount: totalTax,
          totalValue: total,
          gstSupplyType: supplyType,
          placeOfSupply,
          subtotalBeforeTax,
          totalCgst,
          totalSgst,
          totalIgst,
          totalCess,
          createdById: user.id,
          items: {
            create: lines.map((line, i) => ({
              ...(entries[i] ?? {}),
              lineNo: i + 1,
              productId: line.productId,
              quantity: line.quantity,
              uom: line.uom,
              unitPrice: line.unitPrice,
              discountAmount: line.discountAmount,
              cgstRate: line.cgstRate,
              sgstRate: line.sgstRate,
              igstRate: line.igstRate,
              taxRate: line.taxRate,
              taxAmount: line.taxAmount,
              cessRate: line.cessRate,
              cessPerUnit: line.cessPerUnit,
              cessAmount: line.cessAmount,
              lineValue: line.lineValue,
              suggestedRate: line.suggestedRate,
              priceListId: line.priceListId,
              pricingRuleIds: line.pricingRuleIds,
              rateManual: line.rateManual,
              isFree: line.isFree,
              createdById: user.id,
            })),
          },
        },
        include: { customer: true, items: { include: { product: true }, orderBy: SO_LINE_ORDER } },
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'SALES_ORDER',
          entityId: created.id,
          newValues: {
            soNumber: created.soNumber,
            customerId: created.customerId,
            totalValue: created.totalValue?.toString() ?? '0',
            itemCount: lines.length,
          },
        },
        tx,
      );

      await trySetIdempotentResult(
        tx,
        idempotencyCacheKey,
        { soId: created.id, fingerprint },
        user.id,
        idempotencyScope,
      );

      return created;
    });
  }

  async get(user: RequestUser, id: string) {
    const so = await this.prisma.salesOrderHeader.findUnique({
      where: { id },
      include: {
        customer: true,
        shop: { select: { id: true, shopName: true, shopNumber: true } },
        items: { include: { product: true }, orderBy: SO_LINE_ORDER },
        salesQuotation: { select: { id: true, quoteNumber: true } },
        // Apps plan S14: the order's invoices, for links from the order page.
        invoices: { select: { id: true, invoiceNumber: true, invoiceDate: true, status: true, kind: true, totalValue: true }, orderBy: { invoiceDate: 'asc' } },
        // B3.5a: stock held for its lines (dispatch module).
        stockReservations: { select: { salesOrderItemId: true, quantity: true, reservedQuantity: true, status: true, releaseReason: true } },
        // B3.5b: its delivery notes (dispatch module).
        deliveryNotes: { select: { id: true, dnNumber: true, dnDate: true, status: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!so) throw new NotFoundException('Sales order not found');
    assertShopScope(user, so.shopId);
    await this.subscriptions.assertFeatureForShop(so.shopId, 'sales_orders');
    return so;
  }

  /** A draft order with these changes, as it would be saved (the order's own price basis, its GST, its totals). */
  async previewUpdate(user: RequestUser, id: string, dto: UpdateSalesOrderDto) {
    const so = await this.get(user, id);
    this.assertDraft(so);
    return this.previewOf(so.shopId, await this.workOutUpdate(user, so, dto));
  }

  private assertDraft(so: { status: SalesOrderStatus }) {
    if (so.status !== SalesOrderStatus.DRAFT) {
      throw new BadRequestException('Only DRAFT sales orders can be updated');
    }
  }

  /** What a draft becomes with these changes: customer, supply, lines and totals (update and its preview). */
  private async workOutUpdate(user: RequestUser, so: Awaited<ReturnType<SalesOrdersService['get']>>, dto: UpdateSalesOrderDto) {
    const orderDate = dto.orderDate ? new Date(dto.orderDate) : so.orderDate;
    const customerId = dto.customerId ?? so.customerId;
    const customerChanged = customerId !== so.customerId;
    if (customerChanged) {
      const customer = await this.prisma.customer.findUnique({
        where: { id: customerId },
        select: { shopId: true },
      });
      if (!customer || customer.shopId !== so.shopId) {
        throw new BadRequestException('Customer must belong to the selected shop');
      }
    }
    // Kept where it was supplied, unless a new place (or supply type) is given. Another customer without a place named
    // is supplied where they are, as on a new order.
    const keepsPlace = dto.placeOfSupply === undefined && !customerChanged;
    const { supplyType, placeOfSupply } = await this.resolveSupplyType(so.shopId, customerId, {
      placeOfSupply: keepsPlace ? so.placeOfSupply : parsePlaceOfSupply(dto.placeOfSupply),
      supplyType: dto.gstSupplyType ?? (keepsPlace ? so.gstSupplyType : undefined),
      gstinsOnly: keepsPlace && !so.placeOfSupply,
    });
    const given = dto.items ?? so.items.map((line) => ({
      productId: line.productId,
      // As entered (2 BOX at 600), so it converts again to what it was.
      quantity: Number(line.entryQuantity ?? line.quantity),
      uom: line.entryUom ?? line.uom,
      unitPrice: Number(line.entryRate ?? line.unitPrice),
      discountAmount: Number(line.discountAmount),
      taxRate: Number(line.taxRate),
      cgstRate: Number(line.cgstRate ?? 0),
      sgstRate: Number(line.sgstRate ?? 0),
      igstRate: Number(line.igstRate ?? 0),
      cessRate: Number(line.cessRate ?? 0),
      cessPerUnit: Number(line.cessPerUnit ?? 0),
      isFree: line.isFree,
    }));
    const { items: stockLines, entries } = await this.stockItems(user, given);
    // A line sent with no GST rate takes its product's, as on a new order. Where the supply changed sides, the rates of
    // the other side move over.
    const taxed = await this.withProductGst(requireCompanyId(user), stockLines, supplyType);
    const items = supplyType === so.gstSupplyType ? taxed : taxed.map((line) => onSupplySide(line, supplyType));
    const totals = this.computeLineTotals(
      items,
      supplyType,
      // Lines kept as they were keep their suggestion and flags (edits never reprice, B2.1c).
      await this.linePricing.priceDocumentLines(user, { shopId: so.shopId, customerId, date: orderDate }, items, so.items.map((line) => storedPricing({ ...line, unitPrice: exactUnitRate(line) }))),
      so.pricesIncludeTax,
    );
    return { orderDate, customerId, placeOfSupply, pricesIncludeTax: so.pricesIncludeTax, entries, ...totals };
  }

  /** `ifUnmodifiedSince`: the `updatedAt` the form was opened with; an order changed since is refused (RECORD_CHANGED). */
  async update(user: RequestUser, id: string, dto: UpdateSalesOrderDto, ifUnmodifiedSince?: string) {
    const since = unmodifiedSince(ifUnmodifiedSince);
    const so = await this.get(user, id);
    assertAsOf(so.updatedAt, since, ORDER_CHANGED);
    this.assertDraft(so);
    const {
      orderDate,
      customerId,
      supplyType,
      placeOfSupply,
      entries,
      lines,
      total,
      totalDiscount,
      totalTax,
      subtotalBeforeTax,
      totalCgst,
      totalSgst,
      totalIgst,
      totalCess,
    } = await this.workOutUpdate(user, so, dto);

    const updatedSalesPersonId =
      dto.salesPersonId !== undefined ? ((await assignableNode(this.prisma, requireCompanyId(user), 'salesPerson', dto.salesPersonId)) ?? null) : undefined;

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      // First of all take the order as it was read: one confirmed or changed meanwhile keeps its lines.
      const claimed = await tx.salesOrderHeader.updateMany({
        where: { id, status: SalesOrderStatus.DRAFT, ...asOf(since) },
        data: { updatedById: user.id },
      });
      if (claimed.count === 0) throw recordChanged(ORDER_CHANGED);
      await tx.salesOrderItem.deleteMany({ where: { soHeaderId: id } });
      const updated = await tx.salesOrderHeader.update({
        where: { id },
        data: {
          customFields: customFieldsInput(dto.customFields),
          orderDate,
          expectedDate: dto.expectedDate === undefined ? so.expectedDate : dto.expectedDate ? new Date(dto.expectedDate) : null,
          customerId,
          salesPersonId: updatedSalesPersonId,
          remarks: dto.remarks !== undefined ? dto.remarks : so.remarks,
          discountAmount: totalDiscount,
          taxAmount: totalTax,
          totalValue: total,
          gstSupplyType: supplyType,
          placeOfSupply,
          subtotalBeforeTax,
          totalCgst,
          totalSgst,
          totalIgst,
          totalCess,
          updatedById: user.id,
          items: {
            create: lines.map((line, i) => ({
              ...(entries[i] ?? {}),
              lineNo: i + 1,
              productId: line.productId,
              quantity: line.quantity,
              uom: line.uom,
              unitPrice: line.unitPrice,
              discountAmount: line.discountAmount,
              cgstRate: line.cgstRate,
              sgstRate: line.sgstRate,
              igstRate: line.igstRate,
              taxRate: line.taxRate,
              taxAmount: line.taxAmount,
              cessRate: line.cessRate,
              cessPerUnit: line.cessPerUnit,
              cessAmount: line.cessAmount,
              lineValue: line.lineValue,
              suggestedRate: line.suggestedRate,
              priceListId: line.priceListId,
              pricingRuleIds: line.pricingRuleIds,
              rateManual: line.rateManual,
              isFree: line.isFree,
              createdById: user.id,
            })),
          },
        },
        include: {
          customer: true,
          shop: { select: { id: true, shopName: true, shopNumber: true } },
          items: { include: { product: true }, orderBy: SO_LINE_ORDER },
          salesQuotation: { select: { id: true, quoteNumber: true } },
        },
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'SALES_ORDER',
          entityId: id,
          newValues: { soNumber: updated.soNumber, totalValue: updated.totalValue?.toString() ?? '0' },
        },
        tx,
      );

      return updated;
    });
  }

  async remove(user: RequestUser, id: string) {
    const so = await this.get(user, id);
    if (so.status !== SalesOrderStatus.DRAFT) {
      throw new BadRequestException('Only DRAFT sales orders can be deleted');
    }

    await runSerializableTxWithRetry(this.prisma, async (tx) => {
      await tx.salesOrderHeader.delete({ where: { id } });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.DELETE,
          entityType: 'SALES_ORDER',
          entityId: id,
          oldValues: { soNumber: so.soNumber },
        },
        tx,
      );
    });

    return { deleted: true, id };
  }

  async confirm(user: RequestUser, id: string) {
    const so = await this.get(user, id);
    if (so.status === SalesOrderStatus.CONFIRMED) return so;
    if (so.status !== SalesOrderStatus.DRAFT) {
      throw new BadRequestException(`Cannot confirm sales order in status ${so.status}`);
    }

    // B3.5a: with the dispatch module on, confirming holds the stock for every line (or is refused if short).
    const companyId = user.companyId;
    const reserve = companyId ? await this.modules.isEnabled(companyId, so.shopId, 'dispatch') : false;

    const confirmed = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const updated = await tx.salesOrderHeader.updateMany({
        where: { id, status: SalesOrderStatus.DRAFT },
        data: { status: SalesOrderStatus.CONFIRMED, updatedById: user.id },
      });
      if (updated.count === 0) {
        throw new ConflictException('Sales order state changed concurrently');
      }
      if (reserve) {
        await this.reservations.reserve(tx, {
          companyId: companyId!,
          shopId: so.shopId,
          salesOrderId: id,
          lines: so.items.map((item) => ({
            salesOrderItemId: item.id,
            productId: item.productId,
            quantity: new Prisma.Decimal(item.quantity).sub(item.shippedQty),
            label: item.product?.productCode ?? undefined,
          })),
        });
      }
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'SALES_ORDER',
          entityId: id,
          newValues: { status: SalesOrderStatus.CONFIRMED },
        },
        tx,
      );
      return tx.salesOrderHeader.findUniqueOrThrow({
        where: { id },
        include: {
          customer: true,
          shop: { select: { shopName: true } },
          items: { include: { product: true }, orderBy: SO_LINE_ORDER },
        },
      });
    });

    await this.autoSendSalesOrderEmail(user, confirmed).catch(() => undefined);
    await this.documentWhatsApp?.queueAuto(user.id, 'sales-order', confirmed.id);
    return confirmed;
  }

  /**
   * B3.5a: cancels a confirmed order nothing has shipped on or been invoiced against, releasing the stock it held.
   */
  async cancel(user: RequestUser, id: string) {
    const so = await this.get(user, id);
    if (so.status === SalesOrderStatus.CANCELLED) return so;
    if (so.status !== SalesOrderStatus.CONFIRMED) throw new BadRequestException(so.status === SalesOrderStatus.DRAFT ? 'A draft order is deleted, not cancelled' : `Cannot cancel a sales order in status ${so.status}`);
    if (so.items.some((item) => new Prisma.Decimal(item.shippedQty).gt(0))) throw new BadRequestException('Goods have shipped on this order; close it short instead');
    if (so.invoices.some((inv) => inv.status !== 'VOID')) throw new BadRequestException('This order has an invoice; void the invoice first');
    return this.endOrder(user, id, SalesOrderStatus.CANCELLED);
  }

  /** B3.5a: closes a part-shipped order short: what hasn't shipped won't, and the stock it held is released. */
  async closeShort(user: RequestUser, id: string) {
    const so = await this.get(user, id);
    if (so.status === SalesOrderStatus.CLOSED) return so;
    if (so.status !== SalesOrderStatus.CONFIRMED) throw new BadRequestException(`Cannot close a sales order in status ${so.status}`);
    if (!so.items.some((item) => new Prisma.Decimal(item.shippedQty).gt(0))) throw new BadRequestException('Nothing has shipped on this order; cancel it instead');
    return this.endOrder(user, id, SalesOrderStatus.CLOSED);
  }

  private async endOrder(user: RequestUser, id: string, status: 'CANCELLED' | 'CLOSED') {
    await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const ended = await tx.salesOrderHeader.updateMany({ where: { id, status: SalesOrderStatus.CONFIRMED }, data: { status, updatedById: user.id } });
      if (ended.count === 0) throw new ConflictException('Sales order state changed concurrently');
      const released = await this.reservations.releaseOrder(tx, id, status);
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'SALES_ORDER', entityId: id, newValues: { status, reservationsReleased: released } }, tx);
    });
    return this.get(user, id);
  }

  async sendToCustomer(user: RequestUser, id: string, options?: DocumentSendOptions) {
    const order = await this.get(user, id);
    if (order.status === SalesOrderStatus.DRAFT) {
      throw new BadRequestException('Confirm the sales order before emailing it to the customer.');
    }

    const recipient = documentRecipient(
      order.customer.email,
      options,
      `Customer email is missing for "${order.customer.customerName}". Add an email on the customer record and try again.`,
    );

    const shop = await this.prisma.shop.findUnique({
      where: { id: order.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) {
      throw new BadRequestException('Shop not linked to a company');
    }

    const content = this.buildSalesOrderEmailContent(order, shop.company?.companyName ?? 'Company');
    const defaults = salesOrderCustomerDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      order.shopId,
      'sales_order_customer',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('Sales order email notifications are disabled in settings.');
    }

    const trigger = options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL;
    return this.documentEmail.sendSalesOrderEmail(user, {
      ...sendExtras(options, { customerId: order.customerId }),
      salesOrderId: id,
      companyId: shop.companyId,
      shopId: order.shopId,
      recipient,
      content,
      prepared,
      documentNumber: order.soNumber,
      trigger,
    });
  }

  private buildSalesOrderEmailContent(
    order: {
      soNumber: string;
      orderDate: Date;
      expectedDate: Date | null;
      totalValue: Prisma.Decimal | null;
      currency: string;
      shop?: { shopName: string } | null;
      customer: { customerName: string };
    },
    companyName: string,
  ): SalesOrderCustomerEmailContent {
    const total =
      order.totalValue != null
        ? Number(order.totalValue)
        : 0;
    return {
      customerName: order.customer.customerName,
      soNumber: order.soNumber,
      orderDate: formatEmailDate(order.orderDate),
      expectedDate: formatEmailDate(order.expectedDate),
      totalAmount: formatEmailMoney(total, order.currency || 'INR'),
      shopName: order.shop?.shopName ?? '—',
      companyName,
    };
  }

  private async autoSendSalesOrderEmail(
    user: RequestUser,
    order: {
      id: string;
      shopId: string;
      soNumber: string;
      orderDate: Date;
      expectedDate: Date | null;
      totalValue: Prisma.Decimal | null;
      currency: string;
      shop?: { shopName: string } | null;
      customer: { customerName: string; email: string | null };
    },
  ) {
    const recipient = order.customer.email?.trim();
    if (!recipient) return;

    const shop = await this.prisma.shop.findUnique({
      where: { id: order.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shop?.companyId) return;

    const content = this.buildSalesOrderEmailContent(order, shop.company?.companyName ?? 'Company');
    const defaults = salesOrderCustomerDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      order.shopId,
      'sales_order_customer',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) return;

    await this.documentEmail.sendSalesOrderEmail(user, {
      salesOrderId: order.id,
      companyId: shop.companyId,
      shopId: order.shopId,
      recipient,
      content,
      prepared,
      documentNumber: order.soNumber,
      trigger: DocumentEmailTrigger.AUTO,
    });
  }

  /**
   * Full fulfilment helper: ships every line's remaining quantity in one go.
   * For per-line/partial shipments use `fulfillItem` directly.
   */
  async fulfill(user: RequestUser, id: string, serials: Record<string, string[]> = {}) {
    const so = await this.get(user, id);
    if (so.status === SalesOrderStatus.FULFILLED) return so;
    if (so.status !== SalesOrderStatus.CONFIRMED) {
      throw new BadRequestException(
        `Cannot fulfill sales order in status ${so.status}; must be CONFIRMED`,
      );
    }

    for (const item of so.items) {
      const remaining = new Prisma.Decimal(item.quantity).sub(item.shippedQty);
      if (remaining.gt(0)) {
        await this.fulfillItem(user, id, item.id, remaining, serials[item.id]);
      }
    }

    return this.get(user, id);
  }

  /**
   * Partial fulfillment for a single line. Atomically increments
   * `shippedQty`, posts a stock issue with FIFO/AVERAGE costing, and recomputes
   * the header `fulfillmentStatus`/`status` flips based on whether ALL lines
   * are now fully shipped.
   */
  async fulfillItem(
    user: RequestUser,
    soId: string,
    itemId: string,
    qty: Prisma.Decimal | number,
    serialNumbers?: string[],
  ) {
    const requestedQty = asMoney(qty);
    if (requestedQty.lte(0)) {
      throw new BadRequestException('Quantity must be positive');
    }
    await assertEntryDecimals(this.prisma, user.companyId, [{ quantity: requestedQty.toNumber() }]);

    const so = await this.get(user, soId);
    if (so.status !== SalesOrderStatus.CONFIRMED) {
      throw new BadRequestException(
        `Cannot fulfill sales order in status ${so.status}; must be CONFIRMED`,
      );
    }
    const item = so.items.find((it) => it.id === itemId);
    if (!item) throw new NotFoundException('Sales order line not found');
    const remaining = new Prisma.Decimal(item.quantity).sub(item.shippedQty);
    if (remaining.lte(0)) throw new BadRequestException('Line is already fully shipped');
    if (requestedQty.gt(remaining)) {
      throw new BadRequestException(
        `Requested ${requestedQty.toString()} but only ${remaining.toString()} remains on this line`,
      );
    }

    // B3.5b: with Dispatch on, goods leave on a delivery note.
    if (user.companyId && (await this.modules.isEnabled(user.companyId, so.shopId, 'dispatch'))) {
      throw new BadRequestException('With Dispatch on, goods leave on a delivery note: make one from this order');
    }

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const next = await this.shipLines(tx, user, { id: so.id, soNumber: so.soNumber, shopId: so.shopId }, [
        {
          itemId,
          quantity: requestedQty,
          expectedShipped: new Prisma.Decimal(item.shippedQty),
          // Per-shipment idempotency: include the shipped qty before the bump so
          // retries with the same payload short-circuit on the unique index.
          idempotencyKey: `so-fulfill:${so.id}:${item.id}:${item.shippedQty.toString()}`,
          serialNumbers,
        },
      ], { remarks: 'Sales order fulfillment', sourceType: 'SALES_ORDER', sourceId: so.id });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.POST,
          entityType: 'SALES_ORDER',
          entityId: soId,
          newValues: {
            event: 'fulfillItem',
            itemId,
            qty: requestedQty.toString(),
            fulfillmentStatus: next,
          },
        },
        tx,
      );

      return tx.salesOrderHeader.findUniqueOrThrow({
        where: { id: soId },
        include: { customer: true, items: { include: { product: true }, orderBy: SO_LINE_ORDER } },
      });
    });
  }

  /**
   * Ships quantities of an order's lines inside the caller's transaction (fulfilment, B3.5b delivery notes): each
   * line's shippedQty goes up atomically (refusing more than remains, or a line changed meanwhile), its reservation
   * is used, the stock leaves at cost, and Cost of Goods Sold is booked. Then the order's fulfilment status follows.
   */
  async shipLines(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    so: { id: string; soNumber: string; shopId: string },
    lines: { itemId: string; quantity: Prisma.Decimal; idempotencyKey: string; expectedShipped?: Prisma.Decimal; sourceLineId?: string; serialNumbers?: string[] }[],
    opts: { remarks: string; sourceType: string; sourceId: string; documentNumber?: string },
  ): Promise<FulfillmentStatus> {
    const shop = await tx.shop.findUnique({ where: { id: so.shopId }, select: { costingMethod: true } });
    // B3.7b: with the serials module on, serialised products ship with their serials.
    const serialsOn = Boolean(this.serials && user.companyId && (await this.serials.enabled(user.companyId, so.shopId)));
    const customerId = serialsOn ? ((await tx.salesOrderHeader.findUnique({ where: { id: so.id }, select: { customerId: true } }))?.customerId ?? null) : null;
    const method = shop?.costingMethod ?? CostingMethod.AVERAGE;
    // Shipped today in the shop's own calendar, the date the day's other movements carry.
    const date = await shopToday(tx, so.shopId);
    const items = await tx.salesOrderItem.findMany({ where: { id: { in: lines.map((line) => line.itemId) }, soHeaderId: so.id }, select: { id: true, productId: true, quantity: true, shippedQty: true } });
    const itemById = new Map(items.map((item) => [item.id, item]));
    for (const line of lines) {
      const item = itemById.get(line.itemId);
      if (!item) throw new NotFoundException('Sales order line not found');
      const before = line.expectedShipped ?? new Prisma.Decimal(item.shippedQty);
      const remaining = new Prisma.Decimal(item.quantity).sub(before);
      if (line.quantity.gt(remaining)) {
        throw new BadRequestException(`Requested ${line.quantity.toString()} but only ${Prisma.Decimal.max(remaining, 0).toString()} remains on this line`);
      }
      // Atomic shippedQty bump: protects against two concurrent shipments
      // double-counting against the same remaining quantity.
      const bumped = await tx.salesOrderItem.updateMany({
        where: { id: item.id, soHeaderId: so.id, shippedQty: before },
        data: { shippedQty: before.add(line.quantity) },
      });
      if (bumped.count === 0) {
        throw new ConflictException('Sales order line was modified concurrently');
      }
      // The same order line shipped twice in one call: its second shipment starts from the first.
      item.shippedQty = before.add(line.quantity);
      // B3.5a: what this line held is released as it ships, so the outflow can take it.
      await this.reservations.consume(tx, item.id, line.quantity);
      if (serialsOn) {
        const sold = await this.serials!.sell(tx, {
          companyId: user.companyId!,
          shopId: so.shopId,
          productId: item.productId,
          quantity: line.quantity,
          serials: line.serialNumbers,
          customerId,
          date,
          document: { type: opts.sourceType, id: opts.sourceId, number: opts.documentNumber ?? so.soNumber },
          userId: user.id,
          label: `${so.soNumber} line`,
        });
        if (sold.length) await tx.salesOrderItem.update({ where: { id: item.id }, data: { serialNumbers: { push: sold } } });
      }

      // The ledger row carries the cost consumed (COGS), never the sales
      // price: a product with no cost yet ships at zero cost.
      const shipped = await this.valuation.postOutflow(tx, {
        type: TransactionType.GOODS_ISSUE,
        ref: so.soNumber,
        date,
        shopId: so.shopId,
        productId: item.productId,
        qty: line.quantity,
        method,
        remarks: opts.remarks,
        sourceType: opts.sourceType,
        sourceId: opts.sourceId,
        sourceLineId: line.sourceLineId ?? item.id,
        idempotencyKey: line.idempotencyKey,
        userId: user.id,
      });
      // Tell the books what the shipment cost. One announcement per shipment, keyed by its stock ledger row, so a
      // replayed shipment posts nothing twice.
      const cost = shipped.movement.value ?? new Prisma.Decimal(0);
      await this.ledger.onCostOfSale(tx, {
        kind: 'SALES_ORDER_SHIPMENT',
        shopId: so.shopId,
        userId: user.id,
        movementId: shipped.movement.id,
        soNumber: so.soNumber,
        cost,
        byCategory: await stockValuesByCategory(tx, [{ productId: item.productId, value: cost }]),
      });
    }

    // Recompute header fulfillmentStatus from line totals.
    const linesAfter = await tx.salesOrderItem.findMany({
      where: { soHeaderId: so.id },
      select: { quantity: true, shippedQty: true },
    });
    const allShipped = linesAfter.every((l) => new Prisma.Decimal(l.shippedQty).gte(l.quantity));
    const anyShipped = linesAfter.some((l) => new Prisma.Decimal(l.shippedQty).gt(0));
    const next: FulfillmentStatus = allShipped
      ? FulfillmentStatus.FULL
      : anyShipped
        ? FulfillmentStatus.PARTIAL
        : FulfillmentStatus.NONE;

    await tx.salesOrderHeader.update({
      where: { id: so.id },
      data: {
        fulfillmentStatus: next,
        // Only flip the parent status to FULFILLED when the order is fully
        // shipped, matching the legacy contract.
        ...(allShipped ? { status: SalesOrderStatus.FULFILLED } : {}),
        updatedById: user.id,
      },
    });
    await this.lowStock?.announce(tx, {
      shopId: so.shopId,
      userId: user.id,
      document: { type: opts.sourceType, number: opts.documentNumber ?? so.soNumber },
      left: lines.map((line) => ({ productId: itemById.get(line.itemId)!.productId, quantity: line.quantity })),
    });
    return next;
  }
}
