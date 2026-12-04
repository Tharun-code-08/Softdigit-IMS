import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  documentPdfFilename,
  formatDocumentCurrency,
  formatDocumentDate,
  formatDocumentMoney,
} from '../document-pdf.formatters';
import {
  buildDocumentLayoutHtml,
  type DocumentLayoutViewModel,
} from '../templates/document-layout.template';
import { loadShopCompanyContext, supplierPartyLines } from './shop-company';
import { ONE_TIME_SUPPLIER_SELECT, oneTimeSupplierLines } from '../../utils/casual-parties';

const MIN_ROWS = 8;

export async function loadSupplierBillForPdf(prisma: PrismaService, id: string) {
  const bill = await prisma.supplierBillHeader.findUnique({
    where: { id },
    include: {
      supplier: true,
      purchaseOrder: { select: { poNumber: true, ...ONE_TIME_SUPPLIER_SELECT } },
      goodsReceipt: { select: { grNumber: true } },
      tdsSection: { select: { code: true } },
      items: { include: { product: { select: { productCode: true, description: true } } }, orderBy: { lineNo: 'asc' } },
    },
  });
  if (!bill) throw new NotFoundException('Supplier bill not found');
  return bill;
}

export async function buildSupplierBillPdfViewModel(
  prisma: PrismaService,
  bill: Awaited<ReturnType<typeof loadSupplierBillForPdf>>,
): Promise<DocumentLayoutViewModel> {
  const ctx = await loadShopCompanyContext(prisma, bill.shopId);
  // A foreign-currency bill (an import, 6.1c) is printed in its own currency; others as before.
  const foreign = bill.fxRateUsed != null && Boolean(bill.currency);
  const currency = foreign ? bill.currency! : 'INR';
  const money = (value: number) => formatDocumentCurrency(value, currency);

  // Lines from a goods receipt show their product; lines of a bill without one, their own description and HSN.
  // Each line's amount is before GST (the GST follows in the totals), with its GST rate when the bill has GST.
  const withGst = bill.items.some((item) => Number(item.gstRate) > 0);
  const lines = bill.items.map((item) => ({
    code: item.product?.productCode ?? item.hsnCode ?? item.productId?.slice(0, 8) ?? '—',
    description: item.description ?? item.product?.description ?? '—',
    qty: `${formatDocumentMoney(Number(item.quantity))} ${item.uom}`,
    unitPrice: money(Number(item.unitCost)),
    amount: money(Number(item.taxableValue) || Number(item.lineValue)),
    extra: withGst ? `${Number(item.gstRate)}%` : undefined,
  }));

  const subtotal = Number(bill.taxableValue) || bill.items.reduce((sum, item) => sum + Number(item.taxableValue || item.lineValue), 0);
  // Under reverse charge the GST is shown but not added: the buyer pays it to the government.
  const taxLabel = (label: string) => (bill.reverseCharge ? `${label} (reverse charge)` : label);
  const taxRows = [
    { label: taxLabel('CGST'), value: Number(bill.totalCgst) },
    { label: taxLabel('SGST'), value: Number(bill.totalSgst) },
    { label: taxLabel('IGST'), value: Number(bill.totalIgst) },
    { label: taxLabel('Cess'), value: Number(bill.totalCess) },
  ].filter((t) => t.value > 0);
  const grandTotal = Number(bill.totalValue);
  const paid = Number(bill.paidValue);
  // TDS deducted from the bill is paid to the government for the supplier: they are owed the rest.
  const tds = Number(bill.tdsAmount ?? 0);
  const balance = Math.max(grandTotal - tds - paid - Number(bill.debitedValue ?? 0), 0);
  const tdsRows =
    tds > 0
      ? [
          { label: `TDS deducted${bill.tdsSection ? ` (${bill.tdsSection.code} at ${Number(bill.tdsRate)}%)` : ''}`, value: money(-tds) },
          { label: 'Payable after TDS', value: money(grandTotal - tds), bold: true },
        ]
      : [];

  const metaRows = [
    { label: 'Status', value: bill.status },
    ...(bill.reverseCharge ? [{ label: 'Reverse charge', value: 'Yes: GST payable by the recipient' }] : []),
    ...(foreign ? [{ label: 'Exchange rate', value: `1 ${currency} = ${Number(bill.fxRateUsed)}` }] : []),
    ...(bill.supplierInvoiceNumber
      ? [{ label: 'Supplier invoice', value: `${bill.supplierInvoiceNumber}${bill.supplierInvoiceDate ? ` (${formatDocumentDate(bill.supplierInvoiceDate)})` : ''}` }]
      : []),
    ...(bill.purchaseOrder ? [{ label: 'Purchase Order', value: bill.purchaseOrder.poNumber }] : []),
    ...(bill.goodsReceipt ? [{ label: 'Goods Receipt', value: bill.goodsReceipt.grNumber }] : []),
    ...(bill.dueDate ? [{ label: 'Due Date', value: formatDocumentDate(bill.dueDate) }] : []),
    { label: 'Plant', value: ctx.shopName },
  ];

  return {
    documentTitle: 'SUPPLIER BILL',
    documentNumber: bill.billNumber,
    documentDate: formatDocumentDate(bill.billDate),
    companyName: ctx.companyName,
    companyLines: ctx.companyLines,
    partyLabel: 'Supplier',
    // A bill for a one-time supplier's order names the seller from the order.
    partyName: bill.purchaseOrder?.oneTimeSupplierName ?? bill.supplier?.supplierName ?? '—',
    partyLines: bill.purchaseOrder?.oneTimeSupplierName
      ? [...oneTimeSupplierLines(bill.purchaseOrder), 'One-time supplier']
      : bill.supplier ? supplierPartyLines(bill.supplier) : [],
    metaRows,
    lines,
    showExtraColumn: withGst,
    extraColumnHeader: withGst ? 'GST' : '',
    padRowCount: Math.max(0, MIN_ROWS - lines.length),
    totals: [
      { label: 'Subtotal', value: money(subtotal) },
      ...taxRows.map((t) => ({ label: t.label, value: money(t.value) })),
      { label: bill.reverseCharge ? 'Payable to Supplier' : 'Grand Total', value: money(grandTotal), bold: tds === 0 },
      ...tdsRows,
      ...(paid > 0 ? [{ label: 'Paid', value: money(paid) }] : []),
      ...(balance > 0 && paid > 0
        ? [{ label: 'Balance Due', value: money(balance), bold: true }]
        : []),
    ],
    notes: bill.remarks ?? undefined,
    footerNote: 'This document was generated by SoftdigitIMS.',
  };
}

export function supplierBillPdfFilename(billNumber: string): string {
  return documentPdfFilename('supplier-bill', billNumber);
}

export function renderSupplierBillHtml(viewModel: DocumentLayoutViewModel): string {
  return buildDocumentLayoutHtml(viewModel);
}
