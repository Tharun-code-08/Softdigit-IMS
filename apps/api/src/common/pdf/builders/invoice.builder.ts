import { NotFoundException } from '@nestjs/common';
import { formatPlaceOfSupply } from '../../utils/gst-states';
import { INVOICE_TYPE_LABEL, invoiceEndorsement, isExport } from '../../utils/gst-invoice-type';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  documentPdfFilename,
  formatDocumentCurrency,
  formatDocumentDate,
  formatDocumentRate,
} from '../document-pdf.formatters';
import { buildCommercialInvoiceHtml } from '../templates/commercial-invoice.template';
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
    const igst = Number(item.igstAmount);
    const half = Number(item.gstRate) / 2;
    return {
      hsn: item.hsnCode ?? '',
      cgstPct: igst > 0 ? '' : ratePct(half),
      cgstAmt: igst > 0 ? '' : formatDocumentCurrency(Number(item.cgstAmount), currency),
      sgstPct: igst > 0 ? '' : ratePct(half),
      sgstAmt: igst > 0 ? '' : formatDocumentCurrency(Number(item.sgstAmount), currency),
      igstPct: ratePct(Number(item.gstRate)),
      igstAmt: formatDocumentCurrency(igst, currency),
      code: item.product?.productCode ?? 'SERVICE',
      description: [item.description, item.hsnCode ? `HSN: ${item.hsnCode}` : null].filter(Boolean).join(' | '),
      // B3.1c: a line entered in another unit prints as entered (2 BOX at 600); its amounts are the stored ones.
      qty: item.entryUom ? `${formatQty(Number(item.entryQuantity))} ${item.entryUom}` : `${formatQty(Number(item.quantity))} ${item.uom}`,
      unitPrice: formatDocumentRate(Number(item.entryUom ? item.entryRate : item.unitPrice), currency),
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
          // The split as the GST registers work it out: CGST on the taxable value, SGST the rest of the GST.
          const gstAmount = Number(item.taxAmount) - Number(item.cessAmount);
          const taxable = Number(item.lineValue) - Number(item.taxAmount);
          const cgstAmount = Math.min(Math.round(taxable * Number(item.cgstRate)) / 100, gstAmount);
          return {
            hsn: hsn ?? '',
            cgstPct: ratePct(Number(item.cgstRate)),
            cgstAmt: formatDocumentCurrency(Number(item.igstRate) > 0 ? 0 : cgstAmount, currency),
            sgstPct: ratePct(Number(item.sgstRate)),
            sgstAmt: formatDocumentCurrency(Number(item.igstRate) > 0 ? 0 : gstAmount - cgstAmount, currency),
            igstPct: ratePct(Number(item.igstRate)),
            igstAmt: formatDocumentCurrency(Number(item.igstRate) > 0 ? gstAmount : 0, currency),
            code: item.product?.productCode ?? item.productId.slice(0, 8),
            // A till's service line on a fallback order: prefer the line's own text.
            description: [
              item.description ?? item.product?.description ?? '—',
              hsn ? `HSN: ${hsn}` : null,
            ].filter(Boolean).join(' | '),
            qty: item.entryUom ? `${formatQty(Number(item.entryQuantity))} ${item.entryUom}` : `${formatQty(Number(item.quantity))} ${item.uom}`,
            unitPrice: formatDocumentRate(Number(item.entryUom ? item.entryRate : item.unitPrice), currency),
            extra: `${formatDocumentCurrency(Number(item.taxAmount), currency)}${taxRatePct}`,
            amount: formatDocumentCurrency(Number(item.lineValue), currency),
          };
        })
      : [
          {
            code: '—',
            // An invoice made with only an amount: what it was for, when that was written.
            description: invoice.remarks?.trim() || 'Amount as agreed',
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

  // Which house format: exports print as a commercial invoice; an invoice of services only (every line a SAC code,
  // 99…) as a service invoice; everything else as the sales invoice.
  const exported = isExport(invoice.invoiceType);
  const sacOnly = invoice.items.length > 0 && invoice.items.every((item) => (item.hsnCode ?? '').trim().startsWith('99'));
  const variant = exported ? 'commercial' : sacOnly ? 'service' : 'standard';
  // MRP pricing: the rates include GST and the total is their sum; the CGST/SGST shown are inside it.
  const inclusive = invoice.pricesIncludeTax === true;
  const rateLabel = (sameRate: number | null, part: string) => (sameRate !== null && sameRate > 0 ? `${part} (${ratePct(sameRate)})` : part);
  const lineRates = [...new Set(invoice.items.map((item) => Number(item.gstRate)))];
  const oneRate = lineRates.length === 1 ? lineRates[0] : null;
  const country = invoice.exportCountry ? countryName(invoice.exportCountry) : '';
  // The payment line beside TOTAL, from the due date.
  const dueInDays = invoice.dueDate
    ? Math.round((startOfDay(invoice.dueDate) - startOfDay(invoice.invoiceDate)) / 86_400_000)
    : null;
  const paymentTerms =
    dueInDays === null ? undefined : dueInDays <= 0 ? 'Payment is due on receipt.' : `Payment is due within ${dueInDays} day${dueInDays === 1 ? '' : 's'}.`;
  return {
    variant,
    gstColumns: hasGstSplit ? (totalIgst > 0 ? 'igst' : 'split') : undefined,
    columnHeaders: {
      ...(variant === 'service' ? { unitPrice: inclusive ? 'Rate / Hour (incl. GST)' : 'Rate / Hour' } : { unitPrice: inclusive ? 'Rate (incl. GST)' : 'Unit Price' }),
      ...(variant === 'commercial' ? { amount: `Total Price (${currency})` } : {}),
    },
    commercial: exported
      ? {
          invoiceNumber: invoice.invoiceNumber,
          date: formatDocumentDate(invoice.invoiceDate),
          customerPo: so?.soNumber ?? '',
          dateOfExport: invoice.shippingBillDate ? formatDocumentDate(invoice.shippingBillDate) : '',
          countryOfOrigin: 'India',
          blAwbNumber: '',
          finalDestination: country,
          exportRoute: invoice.exportPortCode ? `Port ${invoice.exportPortCode}` : '',
          termsOfSale: '',
          termsOfPayment: paymentTerms ?? '',
          freight: null,
          marks: '',
          notifyParty: [],
          references: [
            invoice.shippingBillNumber ? `Shipping Bill No. ${invoice.shippingBillNumber}${invoice.shippingBillDate ? ` dated ${formatDocumentDate(invoice.shippingBillDate)}` : ''}` : '',
            invoice.lut ? `LUT ${invoice.lut.referenceNumber}` : '',
            INVOICE_TYPE_LABEL[invoice.invoiceType] ?? '',
          ],
          currency,
          lines: invoice.items.length
            ? invoice.items.map((item) => ({
                qty: item.entryUom ? `${formatQty(Number(item.entryQuantity))} ${item.entryUom}` : `${formatQty(Number(item.quantity))} ${item.uom}`,
                description: item.description ?? item.product?.productCode ?? '—',
                hsn: item.hsnCode ?? '',
                unitPrice: formatDocumentRate(Number(item.entryUom ? item.entryRate : item.unitPrice), currency),
                total: formatDocumentCurrency(Number(item.taxableValue), currency),
              }))
            : lines.map((line) => ({ qty: line.qty, description: line.description, hsn: 'hsn' in line ? line.hsn : '', unitPrice: line.unitPrice, total: line.amount })),
          subtotal: formatDocumentCurrency(subtotal, currency),
          handling: '-',
          freightCharge: '-',
          misc: discount > 0 ? `- ${formatDocumentCurrency(discount, currency)}` : '-',
          taxRows: [
            ...(totalIgst > 0 ? [{ label: rateLabel(oneRate, 'IGST'), value: formatDocumentCurrency(totalIgst, currency) }] : []),
            ...(totalCess > 0 ? [{ label: 'Cess', value: formatDocumentCurrency(totalCess, currency) }] : []),
          ],
          total: formatDocumentCurrency(grandTotal, currency),
          certification: '"We hereby certify this invoice to be true and correct."',
          exportStatement: [
            `These goods were exported from India${country ? ` to ${country}` : ''}`,
            'in accordance with the export regulations. Diversion contrary to Indian law prohibited.',
          ],
          endorsement: invoiceEndorsement(invoice.invoiceType) ?? undefined,
        }
      : undefined,
    documentTitle: debitNote ? 'DEBIT NOTE' : exported ? 'COMMERCIAL INVOICE' : sacOnly ? 'SERVICE INVOICE' : 'TAX INVOICE',
    documentNumber: invoice.invoiceNumber,
    documentDate: formatDocumentDate(invoice.invoiceDate),
    companyName: ctx.companyName,
    companyLines: ctx.companyLines,
    partyLabel: exported ? 'Consignee' : 'Bill To',
    // A walk-in buyer prints by their own name and mobile number, not as "Walk-in customer".
    partyName: invoice.walkInName ?? invoice.customer?.customerName ?? '—',
    partyLines: invoice.walkInName
      ? (invoice.walkInPhone ? [`Mobile: ${invoice.walkInPhone}`] : [])
      : invoice.customer ? customerPartyLines(invoice.customer) : [],
    metaRows,
    lines,
    showExtraColumn: true,
    extraColumnHeader: 'Tax',
    padRowCount: Math.max(0, MIN_ROWS - lines.length),
    totals: [
      { label: variant === 'service' ? 'Total Labor' : exported ? 'Subtotal' : 'Taxable Value', value: formatDocumentCurrency(subtotal, currency) },
      ...(discount > 0
        ? [{ label: 'Discount', value: formatDocumentCurrency(discount, currency) }]
        : []),
      ...(hasGstSplit && totalCgst > 0
        ? [{ label: rateLabel(oneRate === null ? null : oneRate / 2, 'CGST'), value: formatDocumentCurrency(totalCgst, currency) }]
        : []),
      ...(hasGstSplit && totalSgst > 0
        ? [{ label: rateLabel(oneRate === null ? null : oneRate / 2, 'SGST'), value: formatDocumentCurrency(totalSgst, currency) }]
        : []),
      ...(hasGstSplit && totalIgst > 0
        ? [{ label: rateLabel(oneRate, 'IGST'), value: formatDocumentCurrency(totalIgst, currency) }]
        : []),
      ...(hasGstSplit && totalCess > 0
        ? [{ label: 'Cess', value: formatDocumentCurrency(totalCess, currency) }]
        : []),
      ...(!hasGstSplit
        ? [{ label: 'Tax', value: formatDocumentCurrency(tax, currency) }]
        : []),
      { label: inclusive ? 'TOTAL (MRP)' : 'TOTAL', value: formatDocumentCurrency(grandTotal, currency), bold: true },
      ...(paid > 0 ? [{ label: 'Paid', value: formatDocumentCurrency(paid, currency) }] : []),
      ...(balance > 0 && paid > 0
        ? [{ label: 'Balance Due', value: formatDocumentCurrency(balance, currency), bold: true }]
        : []),
    ],
    notes:
      [
        inclusive ? 'Prices include GST (MRP): the CGST and SGST shown are part of the total, not added to it.' : null,
        exported ? null : invoiceEndorsement(invoice.invoiceType),
        invoice.remarks,
      ].filter(Boolean).join(' ') || undefined,
    paymentTerms,
    footerNote: 'This document was generated by SoftdigitIMS.',
    einvoice: await loadEinvoicePrint(prisma, debitNote ? 'DEBIT_NOTE' : 'INVOICE', invoice.id),
  };
}

/** Midnight UTC of a date, in ms: whole days between two dates. */
function startOfDay(date: Date): number {
  const d = new Date(date);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** A quantity as printed: 500, 2.5 (no trailing zeros). */
function formatQty(value: number): string {
  return Number.isFinite(value) ? String(Number(value.toFixed(4))) : '0';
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
  // Exports print on the commercial invoice form; everything else in the house format.
  if (viewModel.variant === 'commercial' && viewModel.commercial) {
    return buildCommercialInvoiceHtml({ ...viewModel, commercial: viewModel.commercial });
  }
  return buildDocumentLayoutHtml(viewModel);
}
