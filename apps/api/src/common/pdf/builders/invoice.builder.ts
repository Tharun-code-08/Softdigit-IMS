import { NotFoundException } from '@nestjs/common';
import { formatPlaceOfSupply } from '../../utils/gst-states';
import { INVOICE_TYPE_LABEL, invoiceEndorsement } from '../../utils/gst-invoice-type';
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
import { loadEinvoicePrint } from './einvoice-print';
import { customerPartyLines, loadShopCompanyContext } from './shop-company';

const MIN_ROWS = 8;
/** A GST rate as printed: 18%, 3%, 0.25%. */
const ratePct = (percent: number) => `${Number(percent.toFixed(3))}%`;

export async function loadInvoiceForPdf(prisma: PrismaService, id: string) {
  const invoice = await prisma.invoiceHeader.findUnique({
    where: { id },
    include: {
      customer: true,
      items: { orderBy: { lineNo: 'asc' }, include: { product: { select: { productCode: true } } } },
      againstInvoice: { select: { invoiceNumber: true, invoiceDate: true } },
      lut: { select: { referenceNumber: true } },
      salesOrder: {
        select: {
          soNumber: true,
          gstSupplyType: true,
          totalCgst: true,
          totalSgst: true,
          totalIgst: true,
          totalCess: true,
          items: {
            include: {
              product: { select: { productCode: true, description: true, hsnCode: true } },
            },
          },
        },
      },
    },
  });
  if (!invoice) throw new NotFoundException('Invoice not found');
  return invoice;
}

export async function buildInvoicePdfViewModel(
  prisma: PrismaService,
  invoice: Awaited<ReturnType<typeof loadInvoiceForPdf>>,
): Promise<DocumentLayoutViewModel> {
  const ctx = await loadShopCompanyContext(prisma, invoice.shopId);
  const currency = invoice.currency || 'INR';

  const soItems = invoice.salesOrder?.items ?? [];
  // The invoice's own lines (invoices and debit notes made with lines), else its sales order's, else its total.
  const ownLines = invoice.items.map((item) => {
    const cess = Number(item.cessAmount);
    const gst = Number(item.cgstAmount) + Number(item.sgstAmount) + Number(item.igstAmount) + cess;
    const rate = Number(item.gstRate) > 0 ? ` (${ratePct(Number(item.gstRate))}${cess > 0 ? ' + cess' : ''})` : cess > 0 ? ' (cess)' : '';
    return {
      code: item.product?.productCode ?? '—',
      description: [item.description, item.hsnCode ? `HSN: ${item.hsnCode}` : null].filter(Boolean).join(' | '),
      // B3.1c: a line entered in another unit prints as entered (2 BOX at 600); its amounts are the stored ones.
      qty: item.entryUom ? `${formatDocumentMoney(Number(item.entryQuantity))} ${item.entryUom}` : `${formatDocumentMoney(Number(item.quantity))} ${item.uom}`,
      unitPrice: formatDocumentCurrency(Number(item.entryUom ? item.entryRate : item.unitPrice), currency),
      extra: `${formatDocumentCurrency(gst, currency)}${rate}`,
      amount: formatDocumentCurrency(Number(item.lineValue), currency),
    };
  });
  const lines = ownLines.length
    ? ownLines
    : soItems.length > 0
      ? soItems.map((item) => {
          const hsn = item.product?.hsnCode?.trim();
          // The order line's tax rate is a fraction (0.18 for 18%).
          const taxRatePct = Number(item.taxRate) > 0 ? ` (${ratePct(Number(item.taxRate) * 100)}${Number(item.cessAmount) > 0 ? ' + cess' : ''})` : '';
          return {
            code: item.product?.productCode ?? item.productId.slice(0, 8),
            description: [
              item.product?.description ?? '—',
              hsn ? `HSN: ${hsn}` : null,
            ].filter(Boolean).join(' | '),
            qty: item.entryUom ? `${formatDocumentMoney(Number(item.entryQuantity))} ${item.entryUom}` : `${formatDocumentMoney(Number(item.quantity))} ${item.uom}`,
            unitPrice: formatDocumentCurrency(Number(item.entryUom ? item.entryRate : item.unitPrice), currency),
            extra: `${formatDocumentCurrency(Number(item.taxAmount), currency)}${taxRatePct}`,
            amount: formatDocumentCurrency(Number(item.lineValue), currency),
          };
        })
      : [
          {
            code: '—',
            description: 'Invoice total (no line detail)',
            qty: '1',
            unitPrice: formatDocumentCurrency(Number(invoice.totalValue), currency),
            extra: formatDocumentCurrency(Number(invoice.taxAmount), currency),
            amount: formatDocumentCurrency(Number(invoice.totalValue), currency),
          },
        ];

  const subtotal = invoice.items.length
    ? invoice.items.reduce((sum, item) => sum + Number(item.taxableValue), 0)
    : soItems.length
      ? soItems.reduce((sum, item) => sum + Number(item.lineValue) - Number(item.taxAmount), 0)
      : Number(invoice.totalValue) - Number(invoice.taxAmount);
  const discount = Number(invoice.discountAmount);
  const tax = Number(invoice.taxAmount);
  const grandTotal = Number(invoice.totalValue);
  const paid = Number(invoice.paidValue);
  const balance = Math.max(grandTotal - paid, 0);

  const so = invoice.salesOrder;
  // The GST split the invoice records, else its sales order's.
  const headerGst = Number(invoice.totalCgst) + Number(invoice.totalSgst) + Number(invoice.totalIgst);
  const totalCgst = headerGst > 0 ? Number(invoice.totalCgst) : so ? Number(so.totalCgst) : 0;
  const totalSgst = headerGst > 0 ? Number(invoice.totalSgst) : so ? Number(so.totalSgst) : 0;
  const totalIgst = headerGst > 0 ? Number(invoice.totalIgst) : so ? Number(so.totalIgst) : 0;
  const hasGstSplit = (totalCgst + totalSgst + totalIgst) > 0;
  const totalCess = Number(invoice.totalCess) > 0 ? Number(invoice.totalCess) : so ? Number(so.totalCess) : 0;

  // The state it was supplied to ("Karnataka (29)"); an invoice from before places of supply were kept shows in- or out-of-state.
  const gstSupplyType = so?.gstSupplyType ?? (totalIgst > 0 ? 'INTER_STATE' : 'INTRA_STATE');
  const placeOfSupplyLabel = formatPlaceOfSupply(invoice.placeOfSupply) ?? (gstSupplyType === 'INTER_STATE' ? 'Inter-State' : 'Intra-State');
  const debitNote = invoice.kind === 'DEBIT_NOTE';

  const metaRows = [
    { label: 'Status', value: invoice.status },
    ...(debitNote && invoice.againstInvoice
      ? [{ label: 'Against invoice', value: `${invoice.againstInvoice.invoiceNumber} (${formatDocumentDate(invoice.againstInvoice.invoiceDate)})` }]
      : []),
    ...(so ? [{ label: 'Sales Order', value: so.soNumber }] : []),
    ...(invoice.dueDate ? [{ label: 'Due Date', value: formatDocumentDate(invoice.dueDate) }] : []),
    { label: 'Place of Supply', value: placeOfSupplyLabel },
    // Exports and SEZ supplies (slice 9.3): rule 46 asks for the country of destination; the port, shipping bill and
    // LUT follow when there are any.
    ...(invoice.invoiceType !== 'REGULAR' ? [{ label: 'Supply', value: INVOICE_TYPE_LABEL[invoice.invoiceType] }] : []),
    ...(invoice.exportCountry ? [{ label: 'Country of destination', value: countryName(invoice.exportCountry) }] : []),
    ...(invoice.exportPortCode ? [{ label: 'Port code', value: invoice.exportPortCode }] : []),
    ...(invoice.shippingBillNumber && invoice.shippingBillDate ? [{ label: 'Shipping bill', value: `${invoice.shippingBillNumber} (${formatDocumentDate(invoice.shippingBillDate)})` }] : []),
    ...(invoice.lut ? [{ label: 'LUT', value: invoice.lut.referenceNumber }] : []),
    { label: 'Plant', value: ctx.shopName },
  ];

  return {
    documentTitle: debitNote ? 'DEBIT NOTE' : 'TAX INVOICE',
    documentNumber: invoice.invoiceNumber,
    documentDate: formatDocumentDate(invoice.invoiceDate),
    companyName: ctx.companyName,
    companyLines: ctx.companyLines,
    partyLabel: 'Bill To',
    partyName: invoice.customer?.customerName ?? '—',
    partyLines: invoice.customer ? customerPartyLines(invoice.customer) : [],
    metaRows,
    lines,
    showExtraColumn: true,
    extraColumnHeader: 'Tax',
    padRowCount: Math.max(0, MIN_ROWS - lines.length),
    totals: [
      { label: 'Taxable Value', value: formatDocumentCurrency(subtotal, currency) },
      ...(discount > 0
        ? [{ label: 'Discount', value: formatDocumentCurrency(discount, currency) }]
        : []),
      ...(hasGstSplit && totalCgst > 0
        ? [{ label: 'CGST', value: formatDocumentCurrency(totalCgst, currency) }]
        : []),
      ...(hasGstSplit && totalSgst > 0
        ? [{ label: 'SGST', value: formatDocumentCurrency(totalSgst, currency) }]
        : []),
      ...(hasGstSplit && totalIgst > 0
        ? [{ label: 'IGST', value: formatDocumentCurrency(totalIgst, currency) }]
        : []),
      ...(hasGstSplit && totalCess > 0
        ? [{ label: 'Cess', value: formatDocumentCurrency(totalCess, currency) }]
        : []),
      ...(!hasGstSplit
        ? [{ label: 'Tax', value: formatDocumentCurrency(tax, currency) }]
        : []),
      { label: 'Grand Total', value: formatDocumentCurrency(grandTotal, currency), bold: true },
      ...(paid > 0 ? [{ label: 'Paid', value: formatDocumentCurrency(paid, currency) }] : []),
      ...(balance > 0 && paid > 0
        ? [{ label: 'Balance Due', value: formatDocumentCurrency(balance, currency), bold: true }]
        : []),
    ],
    notes: [invoiceEndorsement(invoice.invoiceType), invoice.remarks].filter(Boolean).join('. ') || undefined,
    footerNote: 'This document was generated by SoftdigitIMS.',
    einvoice: await loadEinvoicePrint(prisma, debitNote ? 'DEBIT_NOTE' : 'INVOICE', invoice.id),
  };
}

/** A country's English name from its ISO 3166 code ("US" → "United States"), else the code. */
function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function invoicePdfFilename(invoiceNumber: string): string {
  return documentPdfFilename('invoice', invoiceNumber);
}

export function renderInvoiceHtml(viewModel: DocumentLayoutViewModel): string {
  return buildDocumentLayoutHtml(viewModel);
}
