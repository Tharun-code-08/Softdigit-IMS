import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import { parsePoRemarks, taxPercentForPoLine } from '../po-remarks';
import { BRANDING_IDENTITY_SELECT, resolveBrandingIdentity } from '../../branding/branding-identity';
import { gstStateCodeFromTaxId } from '../../utils/gst-supply-type';
import { oneTimeSupplierLines } from '../../utils/casual-parties';
import {
  documentPdfFilename,
  formatDocumentDate,
  formatDocumentRate,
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
    product?: { productCode: string; description: string; hsnCode?: string | null } | null;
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
      select: { companyName: true, address: true, brandingProfile: { select: BRANDING_IDENTITY_SELECT } },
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
      select: {
        shopName: true,
        address: true,
        contactPerson: true,
        mobile: true,
        taxId: true,
        brandingProfile: { select: BRANDING_IDENTITY_SELECT },
      },
    }),
  ]);

  // The name, address and GSTIN saved under Settings → Branding win over the bare records.
  const identity = resolveBrandingIdentity({
    company,
    companyProfile: company?.brandingProfile,
    shop,
    shopProfile: shop?.brandingProfile,
  });
  const buyerGstin = identity.gstin;
  const supplierGstin = supplierRow?.taxId?.trim() || null;
  const buyerName = document.buyerCompanyName ?? identity.companyName;
  const buyerLines = [
    ...splitAddressLines(document.buyerAddress ?? identity.address),
    document.buyerPhone ? `Tel: ${document.buyerPhone}` : '',
    buyerGstin ? `GSTIN: ${buyerGstin}` : '',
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
    supplierGstin ? `GSTIN: ${supplierGstin}` : '',
  ].filter(Boolean);

  const plantName = document.shipToCompany ?? shop?.shopName ?? po.shop?.shopName ?? '';
  const deliveryLines = [
    plantName,
    ...splitAddressLines(document.shipToAddress ?? shop?.address),
    document.shipToCityStateZip ?? '',
    document.shipToPhone ?? shop?.mobile ? `Tel: ${document.shipToPhone ?? shop?.mobile}` : '',
    document.shipToName && document.shipToName !== plantName ? `Attn: ${document.shipToName}` : '',
  ].filter(Boolean);

  // One rate per line: by position, then by product or (for a service line) its description.
  // Service lines all share one placeholder product, so the product id alone is not enough.
  const inclusive = document.pricesIncludeTax === true;
  const priced = po.items.map((i, index) => {
    // B3.1b-2: a line ordered in another unit prints as ordered (2 BOX at 600), worth its stored value.
    const qty = Number(i.entryUom ? i.entryQuantity : i.orderQty);
    const rate = Number(i.entryUom ? i.entryRate : i.rate);
    const taxPercent = taxPercentForPoLine(document.lineItemTaxes, i, index);
    const lineAmount = i.entryUom ? Number(i.lineValue) : qty * rate;
    // MRP pricing: the amount includes the GST, which is worked back out of it; else GST goes on top.
    const lineSubtotal = inclusive ? lineAmount / (1 + taxPercent / 100) : lineAmount;
    const lineTaxAmount = inclusive ? lineAmount - lineSubtotal : lineSubtotal * (taxPercent / 100);
    return { item: i, qty, rate, taxPercent, lineTaxAmount, lineTotal: lineSubtotal + lineTaxAmount };
  });
  // A service line sits on the shop's placeholder product (SVC-…): print it as a service, not that code.
  const isService = (i: PoForPdf['items'][number]) =>
    (i.lineCategory?.trim().toLowerCase() === 'service' && Boolean(i.lineDescription?.trim())) ||
    i.product?.description === 'Service line (PO)';
  const lines = priced.map(({ item: i, qty, rate, taxPercent, lineTaxAmount, lineTotal }) => ({
    code: isService(i) ? 'Service' : i.product?.productCode ?? i.productId,
    description: i.lineDescription?.trim() || i.product?.description || '',
    hsn: i.product?.hsnCode?.trim() || '',
    qty: `${Number.isInteger(qty) ? String(qty) : formatDocumentRate(qty, null)}${i.entryUom ? ` ${i.entryUom}` : ''}`,
    unitPrice: formatDocumentRate(rate, null),
    taxPercent: taxPercent > 0 ? `${formatDocumentMoney(taxPercent)}%` : '0%',
    taxAmount: formatDocumentMoney(lineTaxAmount),
    total: formatDocumentMoney(lineTotal),
  }));

  let vatAmt = Number(document.taxAmount) || 0;
  if (vatAmt === 0) {
    vatAmt = priced.reduce((sum, line) => sum + line.lineTaxAmount, 0);
  }
  if (vatAmt === 0) {
    vatAmt = Number(po.taxAmount) || 0;
  }

  // GST split: IGST when the supplier is registered in another state, else half CGST and half SGST.
  const buyerState = gstStateCodeFromTaxId(buyerGstin);
  const supplierState = gstStateCodeFromTaxId(supplierGstin);
  const interState = Boolean(buyerState && supplierState && buyerState !== supplierState);
  const cgst = interState ? 0 : Math.round((vatAmt / 2) * 100) / 100;
  const gstBreakup = vatAmt <= 0
    ? []
    : interState
      ? [{ label: 'IGST', value: formatDocumentMoney(vatAmt) }]
      : [
          { label: 'CGST', value: formatDocumentMoney(cgst) },
          { label: 'SGST', value: formatDocumentMoney(vatAmt - cgst) },
        ];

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
    gstBreakup,
    buyerGstin,
    supplierGstin,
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
      // As they were entered: the GST of each is found by its place.
      items: { orderBy: { createdAt: 'asc' }, include: { product: { select: { productCode: true, description: true, hsnCode: true } } } },
    },
  });
  if (!po) throw new NotFoundException('Purchase order not found');
  return po;
}
