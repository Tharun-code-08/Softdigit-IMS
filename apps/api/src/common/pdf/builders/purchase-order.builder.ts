import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import { parsePoRemarks } from '../po-remarks';
import { oneTimeSupplierLines } from '../../utils/casual-parties';
import {
  documentPdfFilename,
  formatDocumentDate,
  formatDocumentMoney,
  splitAddressLines,
} from '../document-pdf.formatters';
import {
  buildPurchaseOrderHtml,
  type PurchaseOrderPdfViewModel,
} from '../templates/purchase-order.template';

type PoForPdf = {
  poNumber: string;
  poDate: Date | string;
  supplier: string;
  /** A one-time supplier's own details (the order is for the One Time Supplier record). */
  oneTimeSupplierName?: string | null;
  oneTimeSupplierPhone?: string | null;
  oneTimeSupplierEmail?: string | null;
  shopId: string;
  remarks?: string | null;
  totalValue?: unknown;
  taxAmount?: unknown;
  shop?: { shopName?: string | null } | null;
  items: Array<{
    productId: string;
    lineDescription?: string | null;
    lineCategory?: string | null;
    orderQty: unknown;
    rate: unknown;
    lineValue: unknown;
    /** B3.1b-2: the unit it was ordered in, when not the stock unit. */
    entryUom?: string | null;
    entryQuantity?: unknown;
    entryRate?: unknown;
    product?: { productCode: string; description: string } | null;
  }>;
};

export async function buildPurchaseOrderPdfViewModel(
  prisma: PrismaService,
  po: PoForPdf,
  companyId: string,
): Promise<PurchaseOrderPdfViewModel> {
  const { humanRemarks, document } = parsePoRemarks(po.remarks ?? null);
  const [company, supplierRow, shop] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: { companyName: true, address: true },
    }),
    // A one-time supplier prints from the order itself, not the shared record.
    po.oneTimeSupplierName
      ? Promise.resolve(null)
      : prisma.supplier.findFirst({
          where: {
            companyId,
            supplierName: { equals: po.supplier.trim(), mode: 'insensitive' },
          },
        }),
    prisma.shop.findUnique({
      where: { id: po.shopId },
      select: { shopName: true, address: true, contactPerson: true, mobile: true },
    }),
  ]);

  const buyerName = document.buyerCompanyName ?? company?.companyName ?? 'Softdigit Consulting';
  const buyerLines = [
    ...splitAddressLines(document.buyerAddress ?? company?.address),
    document.buyerPhone ? `Tel: ${document.buyerPhone}` : '',
  ].filter(Boolean);

  const oneTime = po.oneTimeSupplierName
    ? { title: po.oneTimeSupplierName, lines: oneTimeSupplierLines(po) }
    : null;
  const supplierTitle = oneTime?.title ?? document.vendorCompanyName ?? supplierRow?.supplierName ?? po.supplier;
  const supplierCity = [supplierRow?.city, supplierRow?.state, supplierRow?.postalCode, supplierRow?.country]
    .filter(Boolean)
    .join(', ');
  const supplierLines = oneTime ? oneTime.lines : [
    document.vendorContact ?? supplierRow?.contactPerson ?? '',
    document.vendorAddress ?? supplierRow?.street ?? '',
    document.vendorCityStateZip ?? supplierCity,
    document.vendorPhone ?? supplierRow?.phone ? `Tel: ${document.vendorPhone ?? supplierRow?.phone}` : '',
  ].filter(Boolean);

  const plantName = document.shipToCompany ?? shop?.shopName ?? po.shop?.shopName ?? '';
  const deliveryLines = [
    plantName,
    ...splitAddressLines(document.shipToAddress ?? shop?.address),
    document.shipToCityStateZip ?? '',
    document.shipToPhone ?? shop?.mobile ? `Tel: ${document.shipToPhone ?? shop?.mobile}` : '',
    document.shipToName && document.shipToName !== plantName ? `Attn: ${document.shipToName}` : '',
  ].filter(Boolean);

  // Pre-index tax rates by productId so both the lines map and the VAT
  // reduce below are O(1) per item instead of O(n) each → O(n) total.
  const taxByProductId = new Map(
    (document.lineItemTaxes ?? []).map((t) => [t.productId, t.taxPercent]),
  );

  const lines = po.items.map((i) => {
    // B3.1b-2: a line ordered in another unit prints as ordered (2 BOX at 600), worth its stored value.
    const qty = Number(i.entryUom ? i.entryQuantity : i.orderQty);
    const rate = Number(i.entryUom ? i.entryRate : i.rate);
    const taxPercent = taxByProductId.get(i.productId) ?? 0;
    const lineAmount = i.entryUom ? Number(i.lineValue) : qty * rate;
    // MRP pricing: the amount includes the GST, which is worked back out of it; else GST goes on top.
    const inclusive = document.pricesIncludeTax === true;
    const lineSubtotal = inclusive ? lineAmount / (1 + taxPercent / 100) : lineAmount;
    const lineTaxAmount = inclusive ? lineAmount - lineSubtotal : lineSubtotal * (taxPercent / 100);
    const lineTotal = inclusive ? lineAmount : lineSubtotal + lineTaxAmount;
    return {
      code: i.product?.productCode ?? i.productId,
      description: i.lineDescription?.trim() || i.product?.description || '',
      qty: `${Number.isInteger(qty) ? String(qty) : formatDocumentMoney(qty)}${i.entryUom ? ` ${i.entryUom}` : ''}`,
      unitPrice: formatDocumentMoney(rate),
      taxPercent: taxPercent > 0 ? `${formatDocumentMoney(taxPercent)}%` : '0%',
      taxAmount: formatDocumentMoney(lineTaxAmount),
      total: formatDocumentMoney(lineTotal),
    };
  });

  let vatAmt = Number(document.taxAmount) || 0;
  if (vatAmt === 0 && document.lineItemTaxes?.length) {
    vatAmt = po.items.reduce((sum, item) => {
      const taxPct = taxByProductId.get(item.productId) ?? 0;
      const sub = item.entryUom ? Number(item.lineValue) : Number(item.orderQty) * Number(item.rate);
      return sum + (document.pricesIncludeTax ? sub - sub / (1 + taxPct / 100) : sub * (taxPct / 100));
    }, 0);
  }
  if (vatAmt === 0) {
    vatAmt = Number(po.taxAmount) || 0;
  }

  // At MRP prices the stored line values include the GST: the net is what is left without it.
  const totalNet = po.items.reduce((sum, i) => sum + Number(i.lineValue), 0) - (document.pricesIncludeTax ? vatAmt : 0);
  const deliveryAmt = Number(document.shippingAmount) || 0;
  const storedGrandTotal = Number(po.totalValue) || 0;
  const grandTotal = Math.max(totalNet + vatAmt + deliveryAmt, storedGrandTotal);

  const minRows = 12;
  const padRowCount = Math.max(0, minRows - lines.length);

  return {
    poNumber: po.poNumber,
    poDate: formatDocumentDate(po.poDate),
    buyerName,
    buyerLines,
    supplierTitle,
    supplierLines,
    deliveryLines,
    deliveryDate: formatDocumentDate(po.poDate),
    paymentTerms: document.paymentTerms ?? supplierRow?.paymentTerms ?? '—',
    requestedBy: document.requisitioner ?? '—',
    department: document.department ?? '—',
    lines,
    padRowCount,
    specialInstructions: humanRemarks || '—',
    totalNet: formatDocumentMoney(totalNet),
    delivery: formatDocumentMoney(deliveryAmt),
    taxTotal: formatDocumentMoney(vatAmt),
    grandTotal: formatDocumentMoney(grandTotal),
  };
}

export function purchaseOrderPdfFilename(poNumber: string): string {
  return documentPdfFilename('purchase-order', poNumber);
}

export function renderPurchaseOrderHtml(viewModel: PurchaseOrderPdfViewModel): string {
  return buildPurchaseOrderHtml(viewModel);
}

export async function resolvePurchaseOrderCompanyId(
  prisma: PrismaService,
  shopId: string,
): Promise<string> {
  const shopRow = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { companyId: true },
  });
  if (!shopRow?.companyId) {
    throw new BadRequestException('Shop not linked to a company');
  }
  return shopRow.companyId;
}

export async function loadPurchaseOrderForPdf(prisma: PrismaService, id: string) {
  const po = await prisma.purchaseOrderHeader.findUnique({
    where: { id },
    include: {
      shop: { select: { shopName: true } },
      items: { include: { product: { select: { productCode: true, description: true } } } },
    },
  });
  if (!po) throw new NotFoundException('Purchase order not found');
  return po;
}
