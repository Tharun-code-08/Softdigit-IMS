import type { BillingCycle, SubscriptionInvoice } from '@prisma/client';
import { planDisplayName } from '../../plans/plan-config';
import {
  documentPdfFilename,
  formatDocumentCurrency,
  formatDocumentDate,
} from '../document-pdf.formatters';
import { formatPlaceOfSupply } from '../../utils/gst-states';
import { sellerDetails } from '../../../modules/subscription-lifecycle/seller';
import {
  buildDocumentLayoutHtml,
  type DocumentLayoutViewModel,
} from '../templates/document-layout.template';

const SOFTDIGIT_COMPANY_NAME = 'Softdigit Consulting';

/**
 * Seller block. The GSTIN printed is the one on the invoice when it was issued, else the one configured now; the line
 * appears only when there is one (a made-up tax id is never printed).
 */
function softdigitCompanyLines(invoiceSellerGstin: string | null): string[] {
  const seller = sellerDetails();
  const gstin = invoiceSellerGstin ?? seller.gstin;
  return [
    ...seller.address.split(/\r?\n/).filter(Boolean),
    'Email: office@softdigitconsulting.com',
    ...(gstin ? [`GSTIN: ${gstin}`] : []),
  ];
}

function cycleDisplayName(cycle: BillingCycle): string {
  return cycle === 'YEARLY' ? 'Yearly' : 'Monthly';
}

export function buildSubscriptionInvoicePdfViewModel(
  invoice: SubscriptionInvoice & {
    company: { companyName: string; address: string | null; companyCode: string };
  },
): DocumentLayoutViewModel {
  const billingSnapshot = invoice.billingAddressSnapshot as
    | { companyName?: string; address?: string; gstNumber?: string }
    | null
    | undefined;

  const amount = invoice.amountPaise / 100;
  const tax = invoice.taxPaise / 100;
  const total = invoice.totalPaise / 100;
  // GST is charged only under the 2027 prices, so a document with tax on it names the plan Starter or Growth.
  const planLabel = planDisplayName(invoice.plan, invoice.taxPaise > 0);
  const cycleLabel = cycleDisplayName(invoice.billingCycle);
  const isCreditNote = invoice.documentType === 'CREDIT_NOTE';
  const money = (value: number) => formatDocumentCurrency(value, invoice.currency);

  const partyLines: string[] = [];
  if (billingSnapshot?.address) {
    partyLines.push(...billingSnapshot.address.split(/\r?\n/).filter(Boolean));
  } else if (invoice.company.address) {
    partyLines.push(...invoice.company.address.split(/\r?\n/).filter(Boolean));
  }
  if (billingSnapshot?.gstNumber ?? invoice.gstNumber) {
    partyLines.push(`GSTIN: ${billingSnapshot?.gstNumber ?? invoice.gstNumber}`);
  }

  const metaRows = [
    { label: 'Plan', value: planLabel },
    { label: 'Billing', value: cycleLabel },
    ...(invoice.periodStartsAt && invoice.periodEndsAt
      ? [{ label: 'Period', value: `${formatDocumentDate(invoice.periodStartsAt)} to ${formatDocumentDate(invoice.periodEndsAt)}` }]
      : []),
    ...(invoice.sacCode && invoice.taxPaise > 0 ? [{ label: 'SAC', value: invoice.sacCode }] : []),
    ...(invoice.placeOfSupply ? [{ label: 'Place of supply', value: formatPlaceOfSupply(invoice.placeOfSupply) ?? invoice.placeOfSupply }] : []),
    { label: 'Currency', value: invoice.currency },
  ];

  // The GST lines show only when tax was charged; an invoice from before GST keeps its old totals.
  const gstRows = invoice.taxPaise > 0
    ? invoice.igstPaise > 0
      ? [{ label: `IGST ${invoice.gstPercent}%`, value: money(invoice.igstPaise / 100) }]
      : [
          { label: `CGST ${invoice.gstPercent / 2}%`, value: money(invoice.cgstPaise / 100) },
          { label: `SGST ${invoice.gstPercent / 2}%`, value: money(invoice.sgstPaise / 100) },
        ]
    : [{ label: 'Tax', value: money(tax) }];

  return {
    documentTitle: isCreditNote ? 'CREDIT NOTE' : invoice.taxPaise > 0 ? 'TAX INVOICE' : 'SUBSCRIPTION INVOICE',
    documentNumber: invoice.invoiceNumber,
    documentDate: formatDocumentDate(invoice.issuedAt),
    companyName: sellerDetails().legalName || SOFTDIGIT_COMPANY_NAME,
    companyLines: softdigitCompanyLines(invoice.sellerGstin),
    partyLabel: isCreditNote ? 'Credit To' : 'Bill To',
    partyName: billingSnapshot?.companyName ?? invoice.company.companyName,
    partyLines,
    metaRows,
    lines: [
      {
        code: planLabel,
        description: isCreditNote
          ? `Credit for SoftdigitIMS ${planLabel} subscription (${cycleLabel})`
          : `SoftdigitIMS ${planLabel} subscription (${cycleLabel})`,
        qty: '1',
        unitPrice: money(amount),
        extra: money(tax),
        amount: money(total),
      },
    ],
    showExtraColumn: true,
    extraColumnHeader: 'Tax',
    padRowCount: 7,
    totals: [
      { label: invoice.taxPaise > 0 ? 'Taxable value' : 'Subtotal', value: money(amount) },
      ...gstRows,
      { label: isCreditNote ? 'Total Credited' : 'Total Paid', value: money(total), bold: true },
    ],
    footerNote: isCreditNote
      ? 'This is a computer-generated credit note from Softdigit Consulting.'
      : 'This is a computer-generated SaaS subscription invoice from Softdigit Consulting.',
  };
}

export function buildSubscriptionInvoicePdfHtml(
  invoice: SubscriptionInvoice & {
    company: { companyName: string; address: string | null; companyCode: string };
  },
): string {
  return buildDocumentLayoutHtml(buildSubscriptionInvoicePdfViewModel(invoice));
}

export function subscriptionInvoicePdfFilename(invoiceNumber: string): string {
  return documentPdfFilename(invoiceNumber.startsWith('SCN') ? 'SCN' : 'SINV', invoiceNumber);
}
