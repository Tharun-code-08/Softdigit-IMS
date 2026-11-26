import * as Handlebars from 'handlebars';
import { escapeHtml } from '../document-pdf.formatters';
import { BRAND_FRAME_CSS, brandBottom, brandFrame, labelLines } from './brand-frame';

export type GstSalesDocumentLine = {
  description: string;
  hsnSac: string;
  qty: string;
  unitPrice: string;
  cgstPercent: string;
  cgstAmount: string;
  sgstPercent: string;
  sgstAmount: string;
  igstPercent: string;
  igstAmount: string;
  amount: string;
};

export type GstSalesDocumentViewModel = {
  documentTitle: string;
  documentNumber: string;
  documentDate: string;
  terms?: string;
  customerPoNumber?: string;
  placeOfSupply?: string;
  supplyTypeLabel?: string;
  isInterState?: boolean;
  companyName: string;
  companyLines: string[];
  brandingLogoUrl?: string | null;
  brandingInitials?: string | null;
  sealUrl?: string | null;
  signatureUrl?: string | null;
  partyName: string;
  partyLines: string[];
  subject?: string;
  lines: GstSalesDocumentLine[];
  padRowCount: number;
  subtotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal?: string;
  /** Cess, shown when there is any. */
  cessTotal?: string;
  cgstRateLabel: string;
  sgstRateLabel: string;
  igstRateLabel?: string;
  totalDue: string;
  totalInWords: string;
  notes?: string;
  termsAndConditions?: string;
  bankDetails?: string[];
  footerNote?: string;
  designHeader?: string;
  generatedAt?: string;
  generatedBy?: string;
  /** MRP pricing: unit prices and line amounts include GST; the CGST/SGST shown are inside the total. */
  pricesIncludeTax?: boolean;
};

// Every value is escaped by buildGstSalesDocumentHtml, so the template does not escape again
// (escaping twice printed "&amp;" for "&").
const GST_SALES_DOCUMENT_TEMPLATE = Handlebars.compile(
  `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>{{documentTitle}} {{documentNumber}}</title>
  <style>${BRAND_FRAME_CSS}
    .items th.grp { border-bottom: 1px solid #9db4d4; }
    .supply { margin: -6px 0 8px; font-size: 8.5pt; color: #5b6b80; text-align: center; }
  </style>
</head>
<body>
  {{> brandHeader}}
  <div class="page">
    <div class="party-heading">Bill To:</div>
    <table class="info">
      <tr>
        <td>
          <table class="rows">
            <tr><td class="k">{{numberLabel}}:</td><td class="v">{{documentNumber}}</td></tr>
            <tr><td class="k">Date:</td><td class="v">{{documentDate}}</td></tr>
            {{#if terms}}<tr><td class="k">Terms:</td><td class="v">{{terms}}</td></tr>{{/if}}
            {{#if customerPoNumber}}<tr><td class="k">Customer PO #:</td><td class="v">{{customerPoNumber}}</td></tr>{{/if}}
            {{#if placeOfSupply}}<tr><td class="k">Place of Supply:</td><td class="v">{{placeOfSupply}}</td></tr>{{/if}}
          </table>
        </td>
        <td>
          <table class="rows">
            <tr><td class="k">Name:</td><td class="v party-name">{{partyName}}</td></tr>
            {{#each partyRows}}<tr><td class="k">{{#if label}}{{label}}:{{/if}}</td><td class="v">{{value}}</td></tr>{{/each}}
          </table>
        </td>
      </tr>
    </table>
    {{#if supplyTypeLabel}}<div class="supply">{{supplyTypeLabel}}</div>{{/if}}

    <table class="items">
      <thead>
        {{#if isInterState}}
        <tr>
          <th rowspan="2" style="width:9%">Quantity</th>
          <th rowspan="2" style="width:11%">HSN/SAC</th>
          <th rowspan="2" class="left">Description</th>
          <th rowspan="2" style="width:12%">{{unitPriceHeader}}</th>
          <th colspan="2" class="grp">IGST</th>
          <th rowspan="2" style="width:13%">{{amountHeader}}</th>
        </tr>
        <tr><th style="width:7%">%</th><th style="width:11%">Amt</th></tr>
        {{else}}
        <tr>
          <th rowspan="2" style="width:9%">Quantity</th>
          <th rowspan="2" style="width:10%">HSN/SAC</th>
          <th rowspan="2" class="left">Description</th>
          <th rowspan="2" style="width:11%">{{unitPriceHeader}}</th>
          <th colspan="2" class="grp">CGST</th>
          <th colspan="2" class="grp">SGST</th>
          <th rowspan="2" style="width:12%">{{amountHeader}}</th>
        </tr>
        <tr><th style="width:6%">%</th><th style="width:9%">Amt</th><th style="width:6%">%</th><th style="width:9%">Amt</th></tr>
        {{/if}}
      </thead>
      <tbody>
        {{#each lines}}
        <tr>
          <td class="center">{{this.qty}}</td>
          <td class="center">{{hsnSac}}</td>
          <td>{{description}}</td>
          <td class="num">{{unitPrice}}</td>
          {{#if ../isInterState}}
          <td class="num">{{igstPercent}}</td>
          <td class="num">{{igstAmount}}</td>
          {{else}}
          <td class="num">{{cgstPercent}}</td>
          <td class="num">{{cgstAmount}}</td>
          <td class="num">{{sgstPercent}}</td>
          <td class="num">{{sgstAmount}}</td>
          {{/if}}
          <td class="num">{{amount}}</td>
        </tr>
        {{/each}}
        {{#each padRows}}
        {{#if ../isInterState}}
        <tr class="pad"><td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
        {{else}}
        <tr class="pad"><td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
        {{/if}}
        {{/each}}
      </tbody>
    </table>

    {{> brandBottom}}

    <div class="sign">
      {{#if sealUrl}}<img class="seal" src="{{sealUrl}}" alt="Company seal" />{{/if}}
      <div class="box">
        {{#if signatureUrl}}<img src="{{signatureUrl}}" alt="Authorized signature" />{{/if}}
        <span class="line">Authorized Signature · {{companyName}}</span>
      </div>
    </div>
    {{> brandCredit}}
  </div>
</body>
</html>`,
  { noEscape: true, preventIndent: true },
);

/** The number row's label: "Invoice Number" on an invoice, "Order Number" on an order, and so on. */
function numberLabelFor(title: string): string {
  const t = title.toUpperCase();
  if (t.includes('INVOICE')) return 'Invoice Number';
  if (t.includes('ORDER')) return 'Order Number';
  if (t.includes('QUOTATION')) return 'Quotation Number';
  if (t.includes('NOTE')) return 'Note Number';
  return 'Number';
}

export function buildGstSalesDocumentHtml(model: GstSalesDocumentViewModel): string {
  const padRows = Array.from({ length: model.padRowCount }, (_, i) => i);
  const companyName = escapeHtml(model.companyName);
  // Terms and conditions, then the footer (branding footer text or the document design's), on one line under the totals.
  const termsLine = [model.termsAndConditions, model.footerNote]
    .map((text) => text?.trim())
    .filter((text): text is string => Boolean(text))
    .map(escapeHtml)
    .join('\n');
  return GST_SALES_DOCUMENT_TEMPLATE({
    ...model,
    frame: brandFrame({
      companyName,
      companyLines: model.companyLines.map(escapeHtml),
      title: escapeHtml(model.documentTitle),
      logoUrl: model.brandingLogoUrl,
      initials: escapeHtml(model.brandingInitials ?? ''),
      designHeader: model.designHeader ? escapeHtml(model.designHeader) : undefined,
      watermark: true,
    }),
    numberLabel: numberLabelFor(model.documentTitle),
    bottom: brandBottom({
      comments: [
        model.pricesIncludeTax ? '<p>Prices include GST (MRP): the CGST and SGST shown are part of the total, not added to it.</p>' : '',
        `<p><span class="lbl">Amount in words:</span> ${escapeHtml(model.totalInWords)}</p>`,
        model.subject ? `<p><span class="lbl">Subject:</span> ${escapeHtml(model.subject)}</p>` : '',
        model.notes ? `<p>${escapeHtml(model.notes)}</p>` : '',
        (model.bankDetails ?? []).length > 0
          ? `<p><span class="lbl">Bank details</span><br />${(model.bankDetails ?? []).map(escapeHtml).join('<br />')}</p>`
          : '',
      ].join(''),
      terms: termsLine,
      totals: [
        { label: model.pricesIncludeTax ? 'Taxable Value' : 'Subtotal', value: escapeHtml(model.subtotal) },
        ...(model.isInterState
          ? [{ label: escapeHtml(model.igstRateLabel ?? 'IGST'), value: escapeHtml(model.igstTotal ?? '') }]
          : [
              { label: escapeHtml(model.cgstRateLabel), value: escapeHtml(model.cgstTotal) },
              { label: escapeHtml(model.sgstRateLabel), value: escapeHtml(model.sgstTotal) },
            ]),
        ...(model.cessTotal ? [{ label: 'Cess', value: escapeHtml(model.cessTotal) }] : []),
        { label: model.pricesIncludeTax ? 'TOTAL (MRP)' : 'TOTAL', value: escapeHtml(model.totalDue), grand: true },
      ],
    }),
    unitPriceHeader: model.pricesIncludeTax ? 'Rate (incl. GST)' : 'Unit Price',
    amountHeader: model.pricesIncludeTax ? 'Amount (incl. GST)' : 'Amount',
    padRows,
    sealUrl: model.sealUrl,
    signatureUrl: model.signatureUrl,
    companyName,
    documentTitle: escapeHtml(model.documentTitle),
    documentNumber: escapeHtml(model.documentNumber),
    documentDate: escapeHtml(model.documentDate),
    terms: model.terms ? escapeHtml(model.terms) : undefined,
    customerPoNumber: model.customerPoNumber ? escapeHtml(model.customerPoNumber) : undefined,
    placeOfSupply: model.placeOfSupply ? escapeHtml(model.placeOfSupply) : undefined,
    supplyTypeLabel: model.supplyTypeLabel ? escapeHtml(model.supplyTypeLabel) : undefined,
    partyName: escapeHtml(model.partyName),
    subject: model.subject ? escapeHtml(model.subject) : undefined,
    partyRows: labelLines(model.partyLines.map(escapeHtml)),
    lines: model.lines.map((line) => ({
      description: escapeHtml(line.description),
      hsnSac: escapeHtml(line.hsnSac),
      qty: escapeHtml(line.qty),
      unitPrice: escapeHtml(line.unitPrice),
      cgstPercent: escapeHtml(line.cgstPercent),
      cgstAmount: escapeHtml(line.cgstAmount),
      sgstPercent: escapeHtml(line.sgstPercent),
      sgstAmount: escapeHtml(line.sgstAmount),
      igstPercent: escapeHtml(line.igstPercent),
      igstAmount: escapeHtml(line.igstAmount),
      amount: escapeHtml(line.amount),
    })),
    subtotal: escapeHtml(model.subtotal),
    cgstTotal: escapeHtml(model.cgstTotal),
    sgstTotal: escapeHtml(model.sgstTotal),
    igstTotal: model.igstTotal ? escapeHtml(model.igstTotal) : undefined,
    cessTotal: model.cessTotal ? escapeHtml(model.cessTotal) : undefined,
    cgstRateLabel: escapeHtml(model.cgstRateLabel),
    sgstRateLabel: escapeHtml(model.sgstRateLabel),
    igstRateLabel: model.igstRateLabel ? escapeHtml(model.igstRateLabel) : undefined,
    totalDue: escapeHtml(model.totalDue),
    totalInWords: escapeHtml(model.totalInWords),
    notes: model.notes ? escapeHtml(model.notes) : undefined,
  });
}
