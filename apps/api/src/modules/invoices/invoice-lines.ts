import { BadRequestException } from '@nestjs/common';
import { bySoLine, SO_LINE_ORDER } from '../sales-orders/line-order';
import { exactUnitRate, type EntryColumns } from '../units/unit-conversion';
import { pricingColumns, type LinePricing } from '../pricing/line-pricing';
import { GstInvoiceType, GstSupplyType, Prisma } from '@prisma/client';
import { EXPORT_PLACE_OF_SUPPLY, isExport, isSez, isZeroRated, underLut } from '../../common/utils/gst-invoice-type';
import { gstStateCodeFromTaxId } from '../../common/utils/gst-supply-type';
import { roundMoney } from '../../common/utils/money';
import { placeOfSupplyFor, shopGstStateCode, supplyTypeFor } from '../../common/utils/place-of-supply';
import { computeSalesOrderLineTotals, forLine, productGstRateToLinePercents } from '../../common/utils/sales-order-gst';
import { servicePeriod } from '../accounting/deferred/deferred-schedule';
import { itemTaxFor, loadHsnRates } from '../accounting/tax/item-tax';

export type InvoiceLineInput = {
  productId?: string;
  description?: string;
  quantity: number;
  uom?: string;
  unitPrice?: number;
  discountAmount?: number;
  /** Combined GST % (e.g. 18, 3, 0.25); defaults to the HSN code's rate, else the product's. */
  gstRate?: number;
  /** Cess % of the taxable value; only with gstRate (otherwise the HSN code's cess applies). */
  cessRate?: number;
  /** Cess per unit; only with gstRate. */
  cessPerUnit?: number;
  hsnCode?: string;
  /** A service over a period (6.4a): both dates or neither; its revenue is deferred and recognized over them. */
  serviceStartDate?: string;
  serviceEndDate?: string;
  /** B2.1c: a free line a pricing rule gives (rate 0). */
  isFree?: boolean;
};

export type InvoiceLineRow = {
  lineNo: number;
  productId: string | null;
  description: string;
  hsnCode: string | null;
  quantity: Prisma.Decimal;
  uom: string;
  unitPrice: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  gstRate: Prisma.Decimal;
  taxableValue: Prisma.Decimal;
  cgstAmount: Prisma.Decimal;
  sgstAmount: Prisma.Decimal;
  igstAmount: Prisma.Decimal;
  cessRate: Prisma.Decimal;
  cessPerUnit: Prisma.Decimal;
  cessAmount: Prisma.Decimal;
  lineValue: Prisma.Decimal;
  serviceStartDate?: Date | null;
  serviceEndDate?: Date | null;
} & Partial<ReturnType<typeof pricingColumns>> & Partial<EntryColumns>;

export type InvoiceTotals = {
  totalValue: Prisma.Decimal;
  /** GST plus cess. */
  taxAmount: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  totalCgst: Prisma.Decimal;
  totalSgst: Prisma.Decimal;
  totalIgst: Prisma.Decimal;
  totalCess: Prisma.Decimal;
};

const ZERO = new Prisma.Decimal(0);

export function totalsOf(rows: InvoiceLineRow[]): InvoiceTotals {
  const sum = (pick: (r: InvoiceLineRow) => Prisma.Decimal) => roundMoney(rows.reduce((s, r) => s.add(pick(r)), ZERO));
  const totalCgst = sum((r) => r.cgstAmount);
  const totalSgst = sum((r) => r.sgstAmount);
  const totalIgst = sum((r) => r.igstAmount);
  const totalCess = sum((r) => r.cessAmount);
  return {
    totalValue: sum((r) => r.lineValue),
    taxAmount: roundMoney(totalCgst.add(totalSgst).add(totalIgst).add(totalCess)),
    discountAmount: sum((r) => r.discountAmount),
    totalCgst,
    totalSgst,
    totalIgst,
    totalCess,
  };
}

/**
 * An invoice's lines from what the client sent: product defaults (description,
 * unit, selling price, HSN) where a field is left out; the GST rate given on the
 * line, else the HSN code's rate and cess (GST setup), else the product's rate;
 * GST split CGST + SGST or IGST by the shop's state against the place of supply
 * (as given, else the customer's GSTIN state, else the state in their address,
 * else the shop's own); amounts worked out the same way as a sales order's and a
 * POS sale's.
 *
 * Exports and supplies to SEZs (slice 9.3) are inter-state whatever the states, so IGST: an export's place of supply
 * is 96 (other countries), an SEZ supply's the unit's state (its GSTIN's). Under a letter of undertaking no IGST is
 * paid: the lines keep their rate, with no tax.
 */
export async function buildInvoiceLines(
  tx: Prisma.TransactionClient,
  args: {
    shopId: string;
    customerId: string;
    items: InvoiceLineInput[];
    placeOfSupply?: string | null;
    /** Supplied over the counter: an unregistered buyer's address does not move the place of supply. */
    overTheCounter?: boolean;
    /** Export, SEZ supply or deemed export (slice 9.3); regular when left out. */
    invoiceType?: GstInvoiceType;
    /** B2.1c: each line's rate and pricing columns (invoices only; credit notes follow the invoice). */
    pricing?: LinePricing[];
    /** MRP pricing: the unit prices include GST (and cess); the tax is worked back out of them. */
    pricesIncludeTax?: boolean;
  },
): Promise<{ rows: InvoiceLineRow[]; totals: InvoiceTotals; supplyType: GstSupplyType; placeOfSupply: string | null }> {
  const [shop, customer] = await Promise.all([
    tx.shop.findUnique({ where: { id: args.shopId }, select: { taxId: true, companyId: true, gstRegistration: { select: { stateCode: true } } } }),
    tx.customer.findUnique({ where: { id: args.customerId }, select: { taxId: true, state: true } }),
  ]);
  const shopState = shopGstStateCode(shop);
  const type = args.invoiceType ?? GstInvoiceType.REGULAR;
  let placeOfSupply = placeOfSupplyFor({ given: args.placeOfSupply, customer, shopState, overTheCounter: args.overTheCounter });
  if (isExport(type)) placeOfSupply = EXPORT_PLACE_OF_SUPPLY;
  if (isSez(type)) {
    placeOfSupply = args.placeOfSupply ?? gstStateCodeFromTaxId(customer?.taxId) ?? null;
    if (!placeOfSupply) throw new BadRequestException("A supply to an SEZ needs the SEZ unit's GSTIN on the customer");
  }
  const supplyType = isZeroRated(type) ? GstSupplyType.INTER_STATE : supplyTypeFor(shopState, placeOfSupply);
  const withoutTax = underLut(type);
  const productIds = [...new Set(args.items.map((i) => i.productId).filter((v): v is string => Boolean(v)))];
  const [products, hsnRates] = await Promise.all([
    productIds.length
      ? tx.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, description: true, uom: true, sellingPrice: true, gstRate: true, hsnCode: true, companyId: true, isActive: true },
        })
      : [],
    loadHsnRates(tx, shop?.companyId),
  ]);
  const productOf = new Map(products.map((p) => [p.id, p]));

  const rows = args.items.map((item, index): InvoiceLineRow => {
    const at = `Line ${index + 1}`;
    const product = item.productId ? productOf.get(item.productId) : undefined;
    if (item.productId && (!product || (product.companyId && product.companyId !== shop?.companyId))) {
      throw new BadRequestException(`${at}: product not found`);
    }
    const description = (item.description ?? product?.description ?? '').trim();
    if (!description) throw new BadRequestException(`${at}: give a product or a description`);
    const priced = args.pricing?.[index];
    const unitPrice = priced?.unitPrice ?? item.unitPrice ?? (product ? Number(product.sellingPrice) : undefined);
    if (unitPrice === undefined) throw new BadRequestException(`${at}: give a unit price`);
    if (item.gstRate === undefined && (item.cessRate !== undefined || item.cessPerUnit !== undefined)) {
      throw new BadRequestException(`${at}: give the GST rate with the cess`);
    }
    const hsnCode = (item.hsnCode ?? product?.hsnCode ?? '').trim() || null;
    const tax = itemTaxFor(hsnRates, {
      lineRate: item.gstRate,
      lineCessRate: item.cessRate,
      lineCessPerUnit: item.cessPerUnit,
      hsnCode,
      productRate: product ? product.gstRate : undefined,
    });
    const gst = forLine(at, () => productGstRateToLinePercents(Number(tax.gstRate), supplyType));
    const computed = forLine(at, () =>
      computeSalesOrderLineTotals(
        {
          quantity: item.quantity,
          unitPrice,
          discountAmount: item.discountAmount ?? 0,
          cgstRate: gst.cgstPercent,
          sgstRate: gst.sgstPercent,
          igstRate: gst.igstPercent,
          cessRate: Number(tax.cessRate),
          cessPerUnit: Number(tax.cessPerUnit),
          pricesIncludeTax: args.pricesIncludeTax,
        },
        supplyType,
      ),
    );
    if (computed.quantity.lte(0)) throw new BadRequestException(`${at}: quantity must be more than zero`);
    // Under a letter of undertaking the rate stays (GSTR-1 reports it) but no IGST or cess is charged.
    if (withoutTax) {
      for (const key of ['cgstAmount', 'sgstAmount', 'igstAmount', 'cessAmount'] as const) computed[key] = new Prisma.Decimal(0);
      // At an MRP, the price stays the price: with no tax charged, all of it is taxable value.
      if (args.pricesIncludeTax) computed.taxable = computed.lineValue;
      else computed.lineValue = roundMoney(computed.taxable);
    }
    const service = servicePeriod(item.serviceStartDate, item.serviceEndDate, at);
    return {
      lineNo: index + 1,
      productId: product?.id ?? null,
      description,
      hsnCode,
      quantity: computed.quantity,
      uom: (item.uom ?? product?.uom ?? 'NOS').trim(),
      unitPrice: computed.unitPrice,
      discountAmount: computed.discountAmount,
      gstRate: computed.cgstRate.add(computed.sgstRate).add(computed.igstRate),
      taxableValue: computed.taxable,
      cgstAmount: computed.cgstAmount,
      sgstAmount: computed.sgstAmount,
      igstAmount: computed.igstAmount,
      cessRate: computed.cessRate,
      cessPerUnit: computed.cessPerUnit,
      cessAmount: computed.cessAmount,
      lineValue: computed.lineValue,
      serviceStartDate: service?.start ?? null,
      serviceEndDate: service?.end ?? null,
      ...(priced ? pricingColumns(priced) : {}),
    };
  });
  return { rows, totals: totalsOf(rows), supplyType, placeOfSupply };
}

/** An invoice's lines copied from its sales order (amounts recomputed from the order's own rates, cess and supply type). */
export async function linesFromSalesOrder(tx: Prisma.TransactionClient, salesOrderId: string): Promise<InvoiceLineRow[]> {
  const so = await tx.salesOrderHeader.findUniqueOrThrow({
    where: { id: salesOrderId },
    select: { gstSupplyType: true, pricesIncludeTax: true, items: { include: { product: { select: { description: true, hsnCode: true } } }, orderBy: SO_LINE_ORDER } },
  });
  return so.items.map((item, index) => {
    const computed = computeSalesOrderLineTotals(
      {
        quantity: item.quantity,
        // B3.1c: a line entered in another unit is worked out from what was entered, exactly (not 12 × 8.33).
        unitPrice: exactUnitRate(item),
        discountAmount: Number(item.discountAmount),
        cgstRate: Number(item.cgstRate),
        sgstRate: Number(item.sgstRate),
        igstRate: Number(item.igstRate),
        cessRate: Number(item.cessRate),
        cessPerUnit: Number(item.cessPerUnit),
        // The order's own pricing basis (MRP-inclusive or not).
        pricesIncludeTax: so.pricesIncludeTax,
      },
      so.gstSupplyType,
    );
    return {
      lineNo: index + 1,
      productId: item.productId,
      description: item.product.description,
      hsnCode: item.product.hsnCode ?? null,
      quantity: computed.quantity,
      uom: item.uom,
      unitPrice: computed.unitPrice,
      discountAmount: computed.discountAmount,
      gstRate: new Prisma.Decimal(item.cgstRate).add(item.sgstRate).add(item.igstRate),
      taxableValue: computed.taxable,
      cgstAmount: computed.cgstAmount,
      sgstAmount: computed.sgstAmount,
      igstAmount: computed.igstAmount,
      cessRate: computed.cessRate,
      cessPerUnit: computed.cessPerUnit,
      cessAmount: computed.cessAmount,
      lineValue: computed.lineValue,
      // The order's pricing goes with its lines (B2.1c).
      suggestedRate: item.suggestedRate,
      priceListId: item.priceListId,
      pricingRuleIds: item.pricingRuleIds,
      rateManual: item.rateManual,
      isFree: item.isFree,
      ...(item.entryUom && item.entryFactor && item.entryQuantity && item.entryRate
        ? { entryUom: item.entryUom, entryFactor: item.entryFactor, entryQuantity: item.entryQuantity, entryRate: item.entryRate }
        : {}),
    };
  });
}

/**
 * B3.5c: an invoice's lines from a delivery note: each line delivered, at its order line's price, tax and pricing,
 * for the quantity delivered (the order line's discount in proportion). Lines follow the order's line order.
 */
export async function linesFromDeliveryNote(tx: Prisma.TransactionClient, deliveryNoteId: string): Promise<InvoiceLineRow[]> {
  const note = await tx.deliveryNote.findUniqueOrThrow({
    where: { id: deliveryNoteId },
    select: {
      salesOrder: { select: { gstSupplyType: true, pricesIncludeTax: true } },
      items: { select: { quantity: true, salesOrderItem: { include: { product: { select: { description: true, hsnCode: true } } } } } },
    },
  });
  const lines = [...note.items].sort((a, b) => bySoLine(a.salesOrderItem, b.salesOrderItem));
  return lines.map(({ quantity, salesOrderItem: item }, index) => {
    const share = new Prisma.Decimal(quantity).div(item.quantity);
    const computed = computeSalesOrderLineTotals(
      {
        quantity,
        unitPrice: exactUnitRate(item),
        discountAmount: Number(roundMoney(new Prisma.Decimal(item.discountAmount).mul(share))),
        cgstRate: Number(item.cgstRate),
        sgstRate: Number(item.sgstRate),
        igstRate: Number(item.igstRate),
        cessRate: Number(item.cessRate),
        cessPerUnit: Number(item.cessPerUnit),
        pricesIncludeTax: note.salesOrder.pricesIncludeTax,
      },
      note.salesOrder.gstSupplyType,
    );
    return {
      lineNo: index + 1,
      productId: item.productId,
      description: item.product.description,
      hsnCode: item.product.hsnCode ?? null,
      quantity: computed.quantity,
      uom: item.uom,
      unitPrice: computed.unitPrice,
      discountAmount: computed.discountAmount,
      gstRate: new Prisma.Decimal(item.cgstRate).add(item.sgstRate).add(item.igstRate),
      taxableValue: computed.taxable,
      cgstAmount: computed.cgstAmount,
      sgstAmount: computed.sgstAmount,
      igstAmount: computed.igstAmount,
      cessRate: computed.cessRate,
      cessPerUnit: computed.cessPerUnit,
      cessAmount: computed.cessAmount,
      lineValue: computed.lineValue,
      suggestedRate: item.suggestedRate,
      priceListId: item.priceListId,
      pricingRuleIds: item.pricingRuleIds,
      rateManual: item.rateManual,
      isFree: item.isFree,
      // In the unit it was ordered in (2 BOX), when that wasn't the stock unit.
      ...(item.entryUom && item.entryFactor && item.entryRate
        ? { entryUom: item.entryUom, entryFactor: item.entryFactor, entryQuantity: new Prisma.Decimal(quantity).div(item.entryFactor).toDecimalPlaces(3), entryRate: item.entryRate }
        : {}),
    };
  });
}
