import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { resolveGstSupplyType, isInterStateSupply } from '../../common/utils/gst-supply-type';
import { roundMoney } from '../../common/utils/money';
import { computeSalesOrderLineTotals, productGstRateToLinePercents } from '../../common/utils/sales-order-gst';

export type InvoiceLineInput = {
  productId?: string;
  description?: string;
  quantity: number;
  uom?: string;
  unitPrice?: number;
  discountAmount?: number;
  /** Combined GST % (e.g. 18); defaults to the product's. */
  gstRate?: number;
  hsnCode?: string;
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
  lineValue: Prisma.Decimal;
};

export type InvoiceTotals = {
  totalValue: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  totalCgst: Prisma.Decimal;
  totalSgst: Prisma.Decimal;
  totalIgst: Prisma.Decimal;
};

const ZERO = new Prisma.Decimal(0);

export function totalsOf(rows: InvoiceLineRow[]): InvoiceTotals {
  const sum = (pick: (r: InvoiceLineRow) => Prisma.Decimal) => roundMoney(rows.reduce((s, r) => s.add(pick(r)), ZERO));
  const totalCgst = sum((r) => r.cgstAmount);
  const totalSgst = sum((r) => r.sgstAmount);
  const totalIgst = sum((r) => r.igstAmount);
  return {
    totalValue: sum((r) => r.lineValue),
    taxAmount: roundMoney(totalCgst.add(totalSgst).add(totalIgst)),
    discountAmount: sum((r) => r.discountAmount),
    totalCgst,
    totalSgst,
    totalIgst,
  };
}

/**
 * An invoice's lines from what the client sent: product defaults (description,
 * unit, selling price, GST rate, HSN) where a field is left out, GST split by
 * the shop's and customer's GSTIN states, amounts computed the same way as a
 * sales order's and a POS sale's.
 */
export async function buildInvoiceLines(
  tx: Prisma.TransactionClient,
  args: { shopId: string; customerId: string; items: InvoiceLineInput[] },
): Promise<{ rows: InvoiceLineRow[]; totals: InvoiceTotals }> {
  const [shop, customer] = await Promise.all([
    tx.shop.findUnique({ where: { id: args.shopId }, select: { taxId: true, companyId: true } }),
    tx.customer.findUnique({ where: { id: args.customerId }, select: { taxId: true } }),
  ]);
  const supplyType = resolveGstSupplyType({ shopTaxId: shop?.taxId, customerTaxId: customer?.taxId });
  const productIds = [...new Set(args.items.map((i) => i.productId).filter((v): v is string => Boolean(v)))];
  const products = productIds.length
    ? await tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, description: true, uom: true, sellingPrice: true, gstRate: true, hsnCode: true, companyId: true, isActive: true },
      })
    : [];
  const productOf = new Map(products.map((p) => [p.id, p]));

  const rows = args.items.map((item, index): InvoiceLineRow => {
    const at = `Line ${index + 1}`;
    const product = item.productId ? productOf.get(item.productId) : undefined;
    if (item.productId && (!product || (product.companyId && product.companyId !== shop?.companyId))) {
      throw new BadRequestException(`${at}: product not found`);
    }
    const description = (item.description ?? product?.description ?? '').trim();
    if (!description) throw new BadRequestException(`${at}: give a product or a description`);
    const unitPrice = item.unitPrice ?? (product ? Number(product.sellingPrice) : undefined);
    if (unitPrice === undefined) throw new BadRequestException(`${at}: give a unit price`);
    const gstRate = item.gstRate ?? (product ? Number(product.gstRate) : 0);
    const gst = productGstRateToLinePercents(gstRate, supplyType);
    const computed = computeSalesOrderLineTotals(
      {
        quantity: item.quantity,
        unitPrice,
        discountAmount: item.discountAmount ?? 0,
        cgstRate: gst.cgstPercent,
        sgstRate: gst.sgstPercent,
        igstRate: gst.igstPercent,
      },
      supplyType,
    );
    if (computed.quantity.lte(0)) throw new BadRequestException(`${at}: quantity must be more than zero`);
    return {
      lineNo: index + 1,
      productId: product?.id ?? null,
      description,
      hsnCode: (item.hsnCode ?? product?.hsnCode ?? '').trim() || null,
      quantity: computed.quantity,
      uom: (item.uom ?? product?.uom ?? 'NOS').trim(),
      unitPrice: computed.unitPrice,
      discountAmount: computed.discountAmount,
      gstRate: new Prisma.Decimal(isInterStateSupply(supplyType) ? gst.igstPercent : gst.cgstPercent + gst.sgstPercent),
      taxableValue: computed.taxable,
      cgstAmount: computed.cgstAmount,
      sgstAmount: computed.sgstAmount,
      igstAmount: computed.igstAmount,
      lineValue: computed.lineValue,
    };
  });
  return { rows, totals: totalsOf(rows) };
}

/** An invoice's lines copied from its sales order (amounts recomputed from the order's own rates and supply type). */
export async function linesFromSalesOrder(tx: Prisma.TransactionClient, salesOrderId: string): Promise<InvoiceLineRow[]> {
  const so = await tx.salesOrderHeader.findUniqueOrThrow({
    where: { id: salesOrderId },
    select: { gstSupplyType: true, items: { include: { product: { select: { description: true, hsnCode: true } } }, orderBy: { createdAt: 'asc' } } },
  });
  return so.items.map((item, index) => {
    const computed = computeSalesOrderLineTotals(
      {
        quantity: Number(item.quantity),
        unitPrice: Number(item.unitPrice),
        discountAmount: Number(item.discountAmount),
        cgstRate: Number(item.cgstRate),
        sgstRate: Number(item.sgstRate),
        igstRate: Number(item.igstRate),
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
      gstRate: new Prisma.Decimal(Number(item.cgstRate) + Number(item.sgstRate) + Number(item.igstRate)),
      taxableValue: computed.taxable,
      cgstAmount: computed.cgstAmount,
      sgstAmount: computed.sgstAmount,
      igstAmount: computed.igstAmount,
      lineValue: computed.lineValue,
    };
  });
}
