import { PosProfilesService } from './pos-profiles.service';
import { SO_LINE_ORDER } from '../sales-orders/line-order';
import { companyPricesIncludeTax } from '../../common/gst/prices-include-tax';
import { PosShiftsService } from './pos-shifts.service';
import { enteredRate, toStockLines } from '../units/unit-conversion';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { OutboxService } from '../../common/event-platform/outbox.service';
import { invoiceCreatedEvent } from '../invoices/invoice-created-event';
import { SerialNumbersService } from '../serials/serial-numbers.service';
import { pricingColumns, NO_PRICING } from '../pricing/line-pricing';
import { LinePricingService } from '../pricing/line-pricing.service';
import { AuditAction, CostingMethod, EinvoiceDocumentType, InvoiceStatus, Prisma, SalesOrderStatus, TransactionType } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope } from '../../common/utils/shop-scope';
import { computeSalesOrderLineTotals, forLine, productGstRateToLinePercents } from '../../common/utils/sales-order-gst';
import { documentTaxTemplate } from '../accounting/tax/document-tax';
import { itemTaxFor, loadHsnRates } from '../accounting/tax/item-tax';
import { placeOfSupplyFor, shopGstStateCode, supplyTypeFor } from '../../common/utils/place-of-supply';
import { asMoney, roundMoney } from '../../common/utils/money';
import { baseCurrencyFor } from '../../common/utils/base-currency';
import { getIdempotentResult, setIdempotentResult } from '../../common/utils/idempotency';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { StockService } from '../stock/stock.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { DocumentVoucherService } from '../accounting/posting/document-voucher.service';
import { EinvoiceRequestService } from '../accounting/gsp/einvoice-request.service';
import { invoiceLines, receiptLines } from '../accounting/posting/sales-lines';
import { SubscriptionService } from '../billing/subscription.service';
import type { CompletePosSaleDto } from './dto/complete-pos-sale.dto';
import { isWalkInCustomer, WALK_IN_CUSTOMER_CODE, WALK_IN_CUSTOMER_NAME, walkInCustomerFor, walkInDetails } from '../../common/utils/casual-parties';

/** What a sale is made of, without its payments (a preview needs no payments). */
type PosSaleInput = Omit<CompletePosSaleDto, 'payments' | 'idempotencyKey'>;
/** Description of the product service lines sell against (it never prints: the invoice lines carry the service's text). */
export const POS_SERVICE_PLACEHOLDER = 'Service line (POS)';

/** The walk-in customer a preview assumes before the shop's first sale makes it (no GSTIN: sold over the counter). */
const WALK_IN_STAND_IN = (shopId: string) => ({ id: 'walk-in', shopId, customerCode: WALK_IN_CUSTOMER_CODE, customerName: WALK_IN_CUSTOMER_NAME, isActive: true, taxId: null, state: null, salesPersonId: null });

@Injectable()
export class PosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly valuation: StockValuationService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly subscriptions: SubscriptionService,
    private readonly stockVouchers: DocumentVoucherService,
    private readonly einvoices: EinvoiceRequestService,
    private readonly linePricing: LinePricingService,
    private readonly profiles: PosProfilesService,
    private readonly shifts: PosShiftsService,
    /** B3.7b: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
    /** invoice.created for webhooks; absent in hand-built unit tests. */
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  /**
   * A sale as it would be completed, without saving it (mobile 3.1, A15): the lines at the till's prices with GST,
   * the total the payments must come to, and any product short of stock. Worked out by the same code as the sale.
   */
  async previewSale(user: RequestUser, dto: PosSaleInput) {
    const prepared = await this.prepareSale(user, dto);
    return this.prisma.$transaction(async (tx) => {
      const shift = await this.shifts.openShiftFor(tx, prepared.shopId, prepared.profile?.id);
      const priced = await this.priceSale(tx, user, dto, prepared, { preview: true });
      // B3.7b: with the serials module on, a serialised product is sold with its serial numbers.
      const serialsOn = Boolean(this.serials && priced.shop.companyId && (await this.serials.enabled(priced.shop.companyId, prepared.shopId)));
      const shortfalls = [] as { productId: string; productCode: string; needed: string; available: string }[];
      for (const [productId, need] of this.demandOf(priced.lines)) {
        const balance = await this.stock.resolveBalance(tx, prepared.shopId, productId);
        if (balance.lt(need.qty)) shortfalls.push({ productId, productCode: need.productCode, needed: need.qty.toString(), available: balance.toString() });
      }
      return {
        shopId: prepared.shopId,
        posProfileId: prepared.profile?.id ?? null,
        /** The till needs an open shift and has none: the sale would be refused. */
        shiftRequired: Boolean(prepared.profile?.requiresShift && !shift),
        customer: { id: priced.customer.id, customerName: priced.customer.customerName },
        currency: priced.currency,
        pricesIncludeTax: priced.pricesIncludeTax,
        supplyType: priced.supplyType,
        placeOfSupply: priced.placeOfSupply,
        lines: priced.lines.map((line, index) => ({
          lineNo: index + 1,
          productId: line.service ? null : line.product.id,
          productCode: line.service ? 'SERVICE' : line.product.productCode,
          description: line.service?.description ?? line.product.description,
          uom: line.service?.uom ?? line.product.uom,
          isService: Boolean(line.service),
          quantity: line.computed.quantity,
          unitPrice: line.computed.unitPrice,
          discountAmount: line.computed.discountAmount,
          // As a percentage (18), like invoice previews; taxRate is the stored fraction (0.18).
          gstRate: new Prisma.Decimal(line.computed.cgstRate).add(line.computed.sgstRate).add(line.computed.igstRate).toNumber(),
          taxableValue: line.computed.taxable,
          cgstAmount: line.computed.cgstAmount,
          sgstAmount: line.computed.sgstAmount,
          igstAmount: line.computed.igstAmount,
          cessAmount: line.computed.cessAmount,
          lineValue: line.computed.lineValue,
          /** Sold only with its serial numbers. */
          needsSerials: !line.service && serialsOn && line.product.isSerialised,
        })),
        totals: {
          totalValue: priced.total,
          taxableValue: roundMoney(priced.total.sub(priced.totalTax)),
          totalCgst: priced.totalCgst,
          totalSgst: priced.totalSgst,
          totalIgst: priced.totalIgst,
          totalCess: priced.totalCess,
          discountAmount: priced.totalDiscount,
        },
        /** Products the shop has fewer of than the sale needs: the sale would be refused. */
        shortfalls,
      };
    });
  }

  /** The shop, till and lines of a sale before its transaction (shared by preview and completeSale). */
  private async prepareSale(user: RequestUser, dto: PosSaleInput) {
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    assertShopScope(user, shopId);
    await this.subscriptions.assertFeatureForShop(shopId, 'invoices');
    // B4a: the till's profile: its payment methods, default customer and price list.
    const profile = await this.profiles.forSale(user, dto.posProfileId, shopId);
    // A walk-in sale is to the shop's walk-in customer, even on a till with another default customer.
    if (dto.walkIn && dto.customerId) throw new BadRequestException('A walk-in sale is to the walk-in customer: leave customerId out');
    const customerId = dto.walkIn ? undefined : (dto.customerId ?? profile?.defaultCustomerId ?? undefined);
    dto.lines.forEach((line, index) => {
      const at = `Line ${index + 1}`;
      if (line.service && line.productId) throw new BadRequestException(`${at}: a line is a product or a service, not both`);
      if (!line.service && !line.productId) throw new BadRequestException(`${at}: choose a product or enter a service`);
      if (line.service && line.isFree) throw new BadRequestException(`${at}: a service line cannot be a free line`);
      if (line.service && line.serialNumbers?.length) throw new BadRequestException(`${at}: a service line has no serial numbers`);
    });
    // B3.1c-3: a line sold in another unit of its product (a box) works in the stock unit (12 pieces).
    const units = await toStockLines(this.prisma, requireCompanyId(user), dto.lines.map((line) => (line.service ? { productId: undefined, quantity: line.quantity, uom: undefined, isFree: false } : { productId: line.productId, quantity: line.quantity, uom: line.uom, isFree: line.isFree })));
    // B2.1c: with the pricing module on, a sale charges the suggested price (POS never takes a price from the till).
    const pricing = await this.linePricing.priceDocumentLines(
      user,
      // No date: today in the company's time zone, the sale's own date.
      { shopId, customerId: customerId ?? null, date: null, priceListId: profile?.priceListId ?? null },
      units.items,
    );
    return { shopId, profile, customerId, units, pricing };
  }

  /** What each product on the sale needs from stock, summing lines that repeat a product. */
  private demandOf(lines: { product: { id: string; productCode: string }; computed: { quantity: Prisma.Decimal }; service?: unknown }[]) {
    const demand = new Map<string, { productCode: string; qty: Prisma.Decimal }>();
    for (const line of lines) {
      if (line.service) continue;
      const prior = demand.get(line.product.id);
      demand.set(line.product.id, { productCode: line.product.productCode, qty: (prior?.qty ?? new Prisma.Decimal(0)).add(line.computed.quantity) });
    }
    return demand;
  }

  /**
   * A sale's customer, lines at the till's prices with GST and totals (shared by preview and completeSale). A preview
   * writes nothing.
   */
  private async priceSale(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    dto: PosSaleInput,
    prepared: Awaited<ReturnType<PosService['prepareSale']>>,
    opts: { preview: boolean },
  ) {
    const { shopId, customerId, units, pricing } = prepared;
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { id: true, shopNumber: true, companyId: true, taxId: true, costingMethod: true, gstRegistration: { select: { stateCode: true } } } });
    if (!shop) throw new NotFoundException('Shop not found');
    // The sale, its invoice and receipts are in the tenant's base currency.
    const currency = await baseCurrencyFor(tx, shop.companyId);
    // A sale for no one is the shop's walk-in customer: made on the first sale, only looked up by a preview.
    const customer = customerId
      ? await tx.customer.findUnique({ where: { id: customerId } })
      : opts.preview
        ? ((await tx.customer.findUnique({ where: { shopId_customerCode: { shopId, customerCode: WALK_IN_CUSTOMER_CODE } } })) ?? WALK_IN_STAND_IN(shopId))
        : await walkInCustomerFor(tx, shopId, user.id);
    if (!customer || customer.shopId !== shopId || !customer.isActive) throw new BadRequestException('Customer must belong to the selected shop');

    const productIds = [...new Set(dto.lines.flatMap((line) => (line.service || !line.productId ? [] : [line.productId])))];
    const products = await tx.product.findMany({ where: { id: { in: productIds }, isActive: true }, select: { id: true, productCode: true, description: true, uom: true, sellingPrice: true, gstRate: true, hsnCode: true, companyId: true, isSerialised: true } });
    const productMap = new Map(products.map((product) => [product.id, product]));
    if (products.length !== productIds.length) throw new BadRequestException('One or more products are unavailable');
    if (products.some((product) => product.companyId && product.companyId !== shop.companyId)) throw new BadRequestException('Product belongs to a different organisation');

    // Sold over the counter: supplied at the shop, unless the buyer is registered elsewhere (their GSTIN state).
    const shopState = shopGstStateCode(shop);
    const placeOfSupply = placeOfSupplyFor({ customer, shopState, overTheCounter: true });
    const supplyType = supplyTypeFor(shopState, placeOfSupply);
    // Each product's GST: its HSN code's rate and cess (GST setup), else its own rate.
    const hsnRates = await loadHsnRates(tx, shop.companyId);
    // MRP pricing (the company's basis): the till total is the shelf price × quantity.
    const pricesIncludeTax = await companyPricesIncludeTax(tx, shop.companyId);
    // Service lines sell against the shop's service placeholder (an order line needs a product); a preview only looks it up.
    const servicePlaceholder = dto.lines.some((line) => line.service) ? await this.servicePlaceholder(tx, shop, user.id, opts.preview) : null;
    const lines = dto.lines.map((input, index) => {
      if (input.service) {
        const at = `Line ${index + 1} (service)`;
        const service = {
          description: input.service.description.trim(),
          hsnCode: input.service.hsnCode?.trim() || null,
          uom: input.service.uom?.trim().toUpperCase() || 'NOS',
        };
        if (!service.description) throw new BadRequestException(`${at}: describe the service`);
        const gst = forLine(at, () => productGstRateToLinePercents(Number(input.service!.gstRate ?? 0), supplyType));
        const computed = forLine(at, () =>
          computeSalesOrderLineTotals({
            quantity: units.items[index].quantity,
            unitPrice: Number(input.service!.unitPrice),
            discountAmount: input.discountAmount ?? 0,
            cgstRate: gst.cgstPercent,
            sgstRate: gst.sgstPercent,
            igstRate: gst.igstPercent,
            cessRate: 0,
            cessPerUnit: 0,
            pricesIncludeTax,
          }, supplyType),
        );
        return { product: servicePlaceholder!, input, computed, columns: NO_PRICING as Omit<(typeof pricing)[number], 'unitPrice'>, entry: null, service };
      }
      const product = productMap.get(input.productId!)!;
      const at = `Line ${index + 1} (${product.productCode})`;
      const { unitPrice: priced, ...columns } = pricing[index] ?? { unitPrice: null, ...NO_PRICING };
      const tax = itemTaxFor(hsnRates, { hsnCode: product.hsnCode, productRate: product.gstRate });
      const gst = forLine(at, () => productGstRateToLinePercents(Number(tax.gstRate), supplyType));
      const computed = forLine(at, () =>
        computeSalesOrderLineTotals({
          quantity: units.items[index].quantity,
          unitPrice: priced ?? Number(product.sellingPrice),
          discountAmount: input.discountAmount ?? 0,
          cgstRate: gst.cgstPercent,
          sgstRate: gst.sgstPercent,
          igstRate: gst.igstPercent,
          cessRate: Number(tax.cessRate),
          cessPerUnit: Number(tax.cessPerUnit),
          pricesIncludeTax,
        }, supplyType),
      );
      return { product, input, computed, columns, entry: units.entries[index], service: null };
    });
    const total = roundMoney(lines.reduce((sum, line) => sum.add(line.computed.lineValue), new Prisma.Decimal(0)));
    const totalDiscount = roundMoney(lines.reduce((sum, line) => sum.add(line.computed.discountAmount), new Prisma.Decimal(0)));
    const totalTax = roundMoney(lines.reduce((sum, line) => sum.add(line.computed.taxAmount), new Prisma.Decimal(0)));
    const totalCgst = roundMoney(lines.reduce((sum, line) => sum.add(line.computed.cgstAmount), new Prisma.Decimal(0)));
    const totalSgst = roundMoney(lines.reduce((sum, line) => sum.add(line.computed.sgstAmount), new Prisma.Decimal(0)));
    const totalIgst = roundMoney(lines.reduce((sum, line) => sum.add(line.computed.igstAmount), new Prisma.Decimal(0)));
    const totalCess = roundMoney(lines.reduce((sum, line) => sum.add(line.computed.cessAmount), new Prisma.Decimal(0)));
    return { shop, currency, customer, lines, total, totalDiscount, totalTax, totalCgst, totalSgst, totalIgst, totalCess, placeOfSupply, supplyType, pricesIncludeTax };
  }

  /**
   * The shop's service placeholder product (SVC-POS-<shop>): order lines need a product, and a service sold at the
   * till has none. It holds no stock; the line's own text, price and GST are on the invoice line. A preview never
   * creates it.
   */
  private async servicePlaceholder(tx: Prisma.TransactionClient, shop: { id: string; shopNumber: string; companyId: string | null }, userId: string, preview: boolean) {
    if (!shop.companyId) throw new BadRequestException('The shop is not linked to a company');
    const productCode = `SVC-POS-${shop.shopNumber.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'GEN'}`;
    const select = { id: true, productCode: true, description: true, uom: true, sellingPrice: true, gstRate: true, hsnCode: true, companyId: true, isSerialised: true } as const;
    const existing = await tx.product.findUnique({ where: { companyId_productCode: { companyId: shop.companyId, productCode } }, select });
    if (preview) return existing ?? { id: '', productCode, description: POS_SERVICE_PLACEHOLDER, uom: 'NOS', sellingPrice: new Prisma.Decimal(0), gstRate: null, hsnCode: null, companyId: shop.companyId, isSerialised: false };
    if (existing) {
      const plant = await tx.productPlant.findFirst({ where: { productId: existing.id, shopId: shop.id } });
      if (!plant) await tx.productPlant.create({ data: { productId: existing.id, shopId: shop.id, minStockLevel: new Prisma.Decimal(0), isActive: true, createdById: userId } });
      return existing;
    }
    return tx.product.create({
      data: {
        companyId: shop.companyId,
        productCode,
        description: POS_SERVICE_PLACEHOLDER,
        uom: 'NOS',
        category: 'Service',
        purchasePrice: new Prisma.Decimal(0),
        sellingPrice: new Prisma.Decimal(0),
        isActive: true,
        createdById: userId,
        plants: { create: { shopId: shop.id, minStockLevel: new Prisma.Decimal(0), isActive: true, createdById: userId } },
      },
      select,
    });
  }

  async completeSale(user: RequestUser, dto: CompletePosSaleDto) {
    // The walk-in buyer's name (required on a walk-in sale) and mobile number, printed on the bill. A sale from an
    // older till that leaves them out is still taken.
    const namesGiven = Boolean(dto.walkInName?.trim() || dto.walkInPhone?.trim());
    const walkIn = dto.walkIn || namesGiven ? walkInDetails(dto) : { walkInName: null, walkInPhone: null };
    const prepared = await this.prepareSale(user, dto);
    const { shopId, profile } = prepared;
    const idemScope = user.companyId ? `company:${user.companyId}` : `shop:${shopId}`;
    const idemKey = dto.idempotencyKey?.trim() ? `pos:sale:${dto.idempotencyKey.trim()}` : undefined;
    if (profile?.paymentMethods.length) {
      const allowed = new Set(profile.paymentMethods.map((m) => m.trim().toUpperCase()));
      const refused = dto.payments.find((p) => !allowed.has(p.method.trim().toUpperCase()));
      if (refused) throw new BadRequestException(`This till takes ${profile.paymentMethods.join(', ')}, not ${refused.method}`);
    }

    const result = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const cached = await getIdempotentResult<{ invoiceId: string }>(tx, idemKey, idemScope);
      if (cached?.invoiceId) {
        const replay = await tx.invoiceHeader.findUnique({
          where: { id: cached.invoiceId },
          include: { customer: true, salesOrder: { include: { items: { include: { product: true }, orderBy: SO_LINE_ORDER } } }, payments: true },
        });
        if (replay) return { invoice: replay, replayed: true };
      }
      // B4b: the sale belongs to the till's open shift; a till that needs one refuses a sale without it.
      const shift = await this.shifts.openShiftFor(tx, shopId, profile?.id);
      if (profile?.requiresShift && !shift) throw new BadRequestException(`Open a shift on the till “${profile.name}” before selling`);

      const { shop, currency, customer, lines, total, totalDiscount, totalTax, totalCgst, totalSgst, totalIgst, totalCess, placeOfSupply, supplyType, pricesIncludeTax } = await this.priceSale(tx, user, dto, prepared, { preview: false });
      if (namesGiven && !isWalkInCustomer(customer)) throw new BadRequestException("A buyer's name and mobile number are only kept for the walk-in customer");
      const paid = roundMoney(dto.payments.reduce((sum, payment) => sum.add(asMoney(payment.amount)), new Prisma.Decimal(0)));
      if (!paid.eq(total)) throw new BadRequestException(`Payment total must equal invoice total (${total.toString()})`);

      // Check stock per product, summing lines that repeat a product.
      for (const [productId, need] of this.demandOf(lines)) {
        const balance = await this.stock.resolveBalance(tx, shopId, productId);
        if (balance.lt(need.qty)) throw new BadRequestException(`Insufficient stock for ${need.productCode}`);
      }

      // The sale's documents and stock movements are dated today in the shop's own calendar (the UTC date is
      // still yesterday from midnight to 05:30 IST); numbering takes the moment itself.
      const now = new Date();
      const saleDate = await shopToday(tx, shopId, now);
      const soNumber = await this.numbers.nextConfiguredShopScopedNumber(tx, { shopId, docType: 'SO', date: now });
      const invoiceNumber = await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'INV', date: now });
      const receiptNumbers = [] as string[];
      for (let i = 0; i < dto.payments.length; i += 1) {
        receiptNumbers.push(await this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'RCPT', date: now }));
      }

      const header = await tx.salesOrderHeader.create({
        data: {
          pricesIncludeTax,
          soNumber, orderDate: saleDate, customerId: customer.id, salesPersonId: customer.salesPersonId, shopId, status: SalesOrderStatus.FULFILLED,
          fulfillmentStatus: 'FULL', remarks: dto.remarks ?? 'POS sale', currency, discountAmount: totalDiscount,
          taxAmount: totalTax, totalValue: total, gstSupplyType: supplyType, placeOfSupply, subtotalBeforeTax: roundMoney(total.sub(totalTax)),
          totalCgst, totalSgst, totalIgst, totalCess, createdById: user.id,
        },
      });
      // Lines are created one by one so each sale line keeps its own order
      // line id. A sale can hold the same product on two lines (e.g. one
      // discounted), and each must leave stock and be costed separately.
      const items = [] as Prisma.SalesOrderItemGetPayload<object>[];
      for (const line of lines) {
        items.push(await tx.salesOrderItem.create({ data: { lineNo: items.length + 1, ...(line.entry ? { entryUom: line.entry.entryUom, entryFactor: line.entry.entryFactor, entryQuantity: line.entry.entryQuantity, entryRate: line.entry.entryRate ?? enteredRate(line.computed.taxable, line.computed.discountAmount, line.entry.entryQuantity) } : {}), soHeaderId: header.id, productId: line.product.id, quantity: line.computed.quantity, shippedQty: line.computed.quantity, uom: line.service?.uom ?? line.product.uom, unitPrice: line.computed.unitPrice, discountAmount: line.computed.discountAmount, cgstRate: line.computed.cgstRate, sgstRate: line.computed.sgstRate, igstRate: line.computed.igstRate, taxRate: line.computed.taxRate, taxAmount: line.computed.taxAmount, cessRate: line.computed.cessRate, cessPerUnit: line.computed.cessPerUnit, cessAmount: line.computed.cessAmount, lineValue: line.computed.lineValue, ...pricingColumns(line.columns), createdById: user.id } }));
      }
      const order = { ...header, items };

      const costingMethod = shop.costingMethod ?? CostingMethod.AVERAGE;
      // B3.7b: with the serials module on, serialised products leave with their serials.
      const serialsOn = Boolean(this.serials && shop.companyId && (await this.serials.enabled(shop.companyId, shopId)));
      let costOfSale = new Prisma.Decimal(0);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const item = items[i];
        // A service leaves no stock and has no serials or cost.
        if (line.service) continue;
        if (serialsOn) {
          const sold = await this.serials!.sell(tx, { companyId: shop.companyId!, shopId, productId: line.product.id, quantity: line.computed.quantity, serials: dto.lines[i].serialNumbers, customerId: customer.id, date: saleDate, document: { type: 'POS_SALE', id: order.id, number: invoiceNumber }, userId: user.id, label: `Line ${i + 1}` });
          if (sold.length) await tx.salesOrderItem.update({ where: { id: item.id }, data: { serialNumbers: sold } });
        }
        // Stock leaves at cost (COGS); a product with no cost yet goes out at zero, never at the selling price.
        const out = await this.valuation.postOutflow(tx, { type: TransactionType.GOODS_ISSUE, ref: soNumber, date: saleDate, shopId, productId: line.product.id, qty: line.computed.quantity, method: costingMethod, remarks: 'POS sale', sourceType: 'POS_SALE', sourceId: order.id, sourceLineId: item.id, idempotencyKey: `pos:${order.id}:${item.id}`, userId: user.id });
        costOfSale = costOfSale.add(out.movement.value ?? 0);
      }
      // Books active: Dr Cost of Goods Sold / Cr Stock In Hand for the sale's stock, at cost. (The sale itself, tax and
      // payment post with the invoice and receipt in a later phase.)
      await this.stockVouchers.post(tx, {
        shopId,
        sourceType: 'POS_SALE',
        sourceId: order.id,
        sourceEvent: 'COST_OF_SALES',
        reference: soNumber,
        description: `Cost of POS sale ${soNumber}`,
        createdById: user.id,
        lines: [
          { key: 'cost_of_goods_sold', shopId, amount: costOfSale },
          { key: 'stock_in_hand', shopId, amount: costOfSale.neg() },
        ],
      });

      // The tax template the rules pick for the sale (as its GST was charged): its accounts take the tax.
      const tax = await documentTaxTemplate(tx, shopId, { kind: 'SALES', partyGstin: customer.taxId, partyStateCode: placeOfSupply, supply: supplyType });
      const invoice = await tx.invoiceHeader.create({ data: { pricesIncludeTax, invoiceNumber, invoiceDate: saleDate, salesOrderId: order.id, customerId: customer.id, salesPersonId: customer.salesPersonId, posShiftId: shift?.id ?? null, shopId, status: InvoiceStatus.PAID, currency, discountAmount: totalDiscount, taxAmount: totalTax, totalCgst, totalSgst, totalIgst, totalCess, totalValue: total, paidValue: total, remarks: dto.remarks ?? 'POS sale', ...walkIn, taxTemplateId: tax.templateId, placeOfSupply, createdById: user.id } });
      // A sale with a service line keeps its own invoice lines, so the bill, e-invoice and GST returns carry the
      // service's own text and SAC (the order line only knows the service placeholder).
      if (lines.some((line) => line.service)) {
        await tx.invoiceItem.createMany({
          data: lines.map((line, i) => ({
            invoiceId: invoice.id,
            lineNo: i + 1,
            productId: line.service ? null : line.product.id,
            description: line.service?.description ?? line.product.description,
            hsnCode: line.service ? line.service.hsnCode : line.product.hsnCode ?? null,
            quantity: line.computed.quantity,
            uom: line.service?.uom ?? line.product.uom,
            unitPrice: line.computed.unitPrice,
            discountAmount: line.computed.discountAmount,
            gstRate: new Prisma.Decimal(line.computed.cgstRate).add(line.computed.sgstRate).add(line.computed.igstRate),
            taxableValue: line.computed.taxable,
            cgstAmount: line.computed.cgstAmount,
            sgstAmount: line.computed.sgstAmount,
            igstAmount: line.computed.igstAmount,
            cessRate: line.computed.cessRate,
            cessPerUnit: line.computed.cessPerUnit,
            cessAmount: line.computed.cessAmount,
            lineValue: line.computed.lineValue,
            ...pricingColumns(line.columns),
            ...(line.entry ? { entryUom: line.entry.entryUom, entryFactor: line.entry.entryFactor, entryQuantity: line.entry.entryQuantity, entryRate: items[i].entryRate } : {}),
          })),
        });
      }
      await this.outbox?.emit(tx, invoiceCreatedEvent(invoice, requireCompanyId(user), 'POS'));
      const payments = [] as Array<{ id: string; receiptNumber: string; amount: Prisma.Decimal; method: string | null }>;
      for (let i = 0; i < dto.payments.length; i += 1) {
        const payment = dto.payments[i];
        payments.push(await tx.paymentReceipt.create({ data: { receiptNumber: receiptNumbers[i], receiptDate: saleDate, invoiceId: invoice.id, shopId, amount: roundMoney(asMoney(payment.amount)), currency, method: payment.method.trim().toUpperCase(), reference: payment.reference?.trim() || null, createdById: user.id } }));
      }
      // Books active: the sale's invoice (Dr Debtors / Cr Output GST / Cr Sales, with the GST worked out above) and
      // each payment (Dr Cash or Bank / Cr Debtors), so the customer's balance nets to zero.
      await this.stockVouchers.post(tx, {
        shopId,
        sourceType: 'INVOICE',
        sourceId: invoice.id,
        sourceEvent: 'POST',
        postingDate: invoice.invoiceDate,
        reference: invoiceNumber,
        description: `POS invoice ${invoiceNumber}`,
        createdById: user.id,
        lines: invoiceLines(invoice, { cgst: totalCgst, sgst: totalSgst, igst: totalIgst, cess: totalCess }, tax.accounts),
      });
      // A sale to a registered business under a GSTIN with e-invoicing on: its IRN is asked for once this commits.
      await this.einvoices.requestInTx(tx, { documentType: EinvoiceDocumentType.INVOICE, documentId: invoice.id, userId: user.id });
      for (const payment of payments) {
        const receivedInto = await this.stockVouchers.cashOrBankAccount(tx, shopId, payment.method);
        if (!receivedInto) break;
        await this.stockVouchers.post(tx, {
          shopId,
          sourceType: 'PAYMENT_RECEIPT',
          sourceId: payment.id,
          sourceEvent: 'POST',
          postingDate: invoice.invoiceDate,
          reference: payment.receiptNumber,
          description: `POS receipt ${payment.receiptNumber} for ${invoiceNumber}`,
          createdById: user.id,
          lines: receiptLines({ shopId, amount: payment.amount }, customer.id, receivedInto),
        });
      }
      await this.audit.logTenant(user, { action: AuditAction.POST, entityType: 'POS_SALE', entityId: invoice.id, newValues: { invoiceNumber, soNumber, total: total.toString(), paymentCount: payments.length } }, tx);
      await setIdempotentResult(tx, idemKey, { invoiceId: invoice.id }, user.id, idemScope, 86400);
      return { invoice: { ...invoice, salesOrder: order, customer, payments }, replayed: false };
    });
    // Who sold it, for the till's printed tax invoice (name, address, GSTIN and PAN).
    // The sale is already saved: a lookup failure only leaves the bill without these details.
    const seller = await this.sellerDetails(shopId).catch(() => null);
    return { ...result, seller };
  }

  /**
   * The selling business as a tax invoice shows it: the GST registration the shop sells under
   * (else the company's default one), its legal name and address, falling back to the company
   * and shop. The PAN is characters 3 to 12 of the GSTIN.
   */
  private async sellerDetails(shopId: string) {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: {
        shopName: true,
        address: true,
        taxId: true,
        companyId: true,
        company: { select: { companyName: true, address: true } },
        gstRegistration: { select: { gstin: true, legalName: true, tradeName: true, address: true, location: true, pincode: true } },
      },
    });
    if (!shop) return null;
    const registration =
      shop.gstRegistration ??
      (shop.companyId
        ? await this.prisma.gstRegistration.findFirst({
            where: { companyId: shop.companyId, isActive: true },
            orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
            select: { gstin: true, legalName: true, tradeName: true, address: true, location: true, pincode: true },
          })
        : null);
    const gstin = (registration?.gstin ?? shop.taxId ?? '').trim().toUpperCase() || null;
    const pan = gstin && /^\d{2}[A-Z]{5}\d{4}[A-Z]/.test(gstin) ? gstin.slice(2, 12) : null;
    const address = [registration?.address, registration?.location, registration?.pincode].filter((part) => part?.trim()).join(', ');
    return {
      name: registration?.legalName?.trim() || shop.company?.companyName || shop.shopName,
      tradeName: registration?.tradeName?.trim() || null,
      shopName: shop.shopName,
      address: address || shop.address || shop.company?.address || '',
      gstin,
      pan,
    };
  }
}
