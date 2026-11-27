import * as Handlebars from 'handlebars';
import { escapeHtml } from '../document-pdf.formatters';
import { BRAND_FRAME_CSS, brandBottom, brandFrame, labelLines } from './brand-frame';
import type { CommercialInvoiceData } from './commercial-invoice.template';

export type DocumentLayoutLine = {
  code: string;
  description: string;
  qty: string;
  unitPrice: string;
  amount: string;
  extra?: string;
  /** HSN / SAC code: its own column on a commercial invoice. */
  hsn?: string;
  /** The line's GST split, printed when `gstColumns` is set: rate ("9%") and amount for each part. */
  cgstPct?: string;
  cgstAmt?: string;
  sgstPct?: string;
  sgstAmt?: string;
  igstPct?: string;
  igstAmt?: string;
};

/** A document's e-invoice as printed: IRN, acknowledgement, and the signed QR code as an image. */
export type DocumentLayoutEinvoice = { irn: string; ackNumber: string; ackDate: string; qrDataUrl: string; note?: string };

/**
 * Which house format the page follows:
 * - standard: Quantity · Item # · Description · Unit Price · Amount (the sales invoice format);
 * - service: Description · Hours · Rate / Hour · Amount, totals as Total Labor / tax / TOTAL (the service invoice format);
 * - commercial: shipper, consignee and shipment details, then Quantity · Description · H.S. Number · Unit Price ·
 *   Total Price, and the exporter's certification (the commercial invoice format, for exports).
 */
export type DocumentLayoutVariant = 'standard' | 'service' | 'commercial';

export type DocumentLayoutViewModel = {
  documentTitle: string;
  documentNumber: string;
  documentDate: string;
  companyName: string;
  companyLines: string[];
  brandingLogoUrl?: string | null;
  brandingInitials?: string | null;
  partyLabel: string;
  partyName: string;
  partyLines: string[];
  metaRows: Array<{ label: string; value: string }>;
  lines: DocumentLayoutLine[];
  showExtraColumn: boolean;
  extraColumnHeader: string;
  totals: Array<{ label: string; value: string; bold?: boolean }>;
  notes?: string;
  footerNote?: string;
  designHeader?: string;
  padRowCount: number;
  /** Column headings; omitted, Quantity / Item # / Description / Unit Price / Amount. */
  columnHeaders?: Partial<Record<'code' | 'description' | 'qty' | 'unitPrice' | 'amount', string>>;
  /** Invoices, debit notes and credit notes with a live IRN. */
  einvoice?: DocumentLayoutEinvoice;
  /** The GST split as columns on each line, in place of the extra column: CGST + SGST, or IGST. */
  gstColumns?: 'split' | 'igst';
  variant?: DocumentLayoutVariant;
  /** Commercial invoice: shipment details (shipper, consignee, destination, terms…) as label/value pairs. */
  shipmentRows?: Array<{ label: string; value: string }>;
  /** Commercial invoice: the exporter's declaration printed above the signature. */
  certification?: string[];
  /** The payment line beside TOTAL ("Payment is due within 15 days."). */
  paymentTerms?: string;
  /** Export invoices: the commercial invoice form's figures (rendered by buildCommercialInvoiceHtml). */
  commercial?: CommercialInvoiceData;
};

const DEFAULT_HEADERS = { code: 'Item #', description: 'Description', qty: 'Quantity', unitPrice: 'Unit Price', amount: 'Amount' };

// Every value is escaped by buildDocumentLayoutHtml, so the template does not escape again
// (escaping twice printed "&amp;" for "&").
const DOCUMENT_LAYOUT_TEMPLATE = Handlebars.compile(
  `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>{{documentTitle}} {{documentNumber}}</title>
  <style>${BRAND_FRAME_CSS}
    .einvoice { display: flex; gap: 12px; align-items: stretch; margin: 0 0 12px; }
    .einvoice .details { flex: 1; border: 1px solid #8796ab; padding: 7px 9px; font-size: 9pt; line-height: 1.5; }
    .einvoice .details .ttl { font-weight: 700; color: #153b70; margin-bottom: 2px; }
    .einvoice .irn { font-family: Consolas, 'Courier New', monospace; font-size: 8pt; word-break: break-all; }
    .einvoice .test { color: #b45309; font-weight: 700; }
    .einvoice img { width: 108px; height: 108px; border: 1px solid #9db4d4; padding: 4px; }
    .items th.grp { border-bottom: 1px solid #9db4d4; }
    .shipment { width: 100%; border-collapse: collapse; margin: -4px 0 12px; table-layout: fixed; }
    .shipment td { border: 1px solid #8796ab; padding: 5px 8px; font-size: 8.8pt; vertical-align: top; }
    .shipment .k { display: block; font-size: 7.5pt; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #153b70; margin-bottom: 2px; }
    .certify { margin-top: 12px; font-size: 8.5pt; line-height: 1.5; color: #1f2937; }
    .certify p { margin: 0 0 4px; }
    .certify .quote { font-weight: 700; text-transform: uppercase; letter-spacing: 0.02em; }
  </style>
</head>
<body>
  {{> brandHeader}}
  <div class="page">
    <div class="party-heading">{{partyLabel}}:</div>
    <table class="info">
      <tr>
        <td>
          <table class="rows">
            <tr><td class="k">{{numberLabel}}:</td><td class="v">{{documentNumber}}</td></tr>
            <tr><td class="k">Date:</td><td class="v">{{documentDate}}</td></tr>
            {{#each metaRows}}<tr><td class="k">{{label}}:</td><td class="v">{{value}}</td></tr>{{/each}}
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

    {{#if shipmentPairs}}
    <table class="shipment">
      {{#each shipmentPairs}}
      <tr>{{#each this}}<td><span class="k">{{label}}</span>{{value}}</td>{{/each}}</tr>
      {{/each}}
    </table>
    {{/if}}

    {{#if einvoice}}
    <div class="einvoice">
      <div class="details">
        <div class="ttl">E-Invoice</div>
        <div><strong>IRN</strong> <span class="irn">{{einvoice.irn}}</span></div>
        <div><strong>Ack No.</strong> {{einvoice.ackNumber}} &nbsp; <strong>Ack Date</strong> {{einvoice.ackDate}}</div>
        {{#if einvoice.note}}<div class="test">{{einvoice.note}}</div>{{/if}}
      </div>
      <img src="{{einvoice.qrDataUrl}}" alt="E-invoice QR code" />
    </div>
    {{/if}}

    <table class="items">
      <thead>
        <tr>
          {{#if isService}}
          <th class="left" {{#if gstColumns}}rowspan="2"{{/if}}>{{headers.description}}</th>
          <th style="width:10%" {{#if gstColumns}}rowspan="2"{{/if}}>Hours</th>
          <th style="width:13%" {{#if gstColumns}}rowspan="2"{{/if}}>{{headers.unitPrice}}</th>
          {{else if isCommercial}}
          <th style="width:11%">{{headers.qty}}</th>
          <th class="left">{{headers.description}}</th>
          <th style="width:14%">H.S. Number</th>
          <th style="width:14%">{{headers.unitPrice}}</th>
          {{else}}
          <th style="width:10%" {{#if gstColumns}}rowspan="2"{{/if}}>{{headers.qty}}</th>
          <th style="width:12%" {{#if gstColumns}}rowspan="2"{{/if}}>{{headers.code}}</th>
          <th class="left" {{#if gstColumns}}rowspan="2"{{/if}}>{{headers.description}}</th>
          <th style="width:12%" {{#if gstColumns}}rowspan="2"{{/if}}>{{headers.unitPrice}}</th>
          {{/if}}
          {{#if gstSplit}}<th colspan="2" class="grp">CGST</th><th colspan="2" class="grp">SGST</th>
          {{else if gstIgst}}<th colspan="2" class="grp">IGST</th>
          {{else if showExtraColumn}}<th style="width:12%">{{extraColumnHeader}}</th>{{/if}}
          <th style="width:13%" {{#if gstColumns}}rowspan="2"{{/if}}>{{headers.amount}}</th>
        </tr>
        {{#if gstSplit}}<tr><th style="width:5%">%</th><th style="width:8%">Amt</th><th style="width:5%">%</th><th style="width:8%">Amt</th></tr>{{/if}}
        {{#if gstIgst}}<tr><th style="width:6%">%</th><th style="width:10%">Amt</th></tr>{{/if}}
      </thead>
      <tbody>
        {{#each lines}}
        <tr>
          {{#if ../isService}}
          <td>{{description}}</td>
          <td class="center">{{this.qty}}</td>
          <td class="num">{{unitPrice}}</td>
          {{else if ../isCommercial}}
          <td class="center">{{this.qty}}</td>
          <td>{{description}}</td>
          <td class="center">{{hsn}}</td>
          <td class="num">{{unitPrice}}</td>
          {{else}}
          <td class="center">{{this.qty}}</td>
          <td>{{code}}</td>
          <td>{{description}}</td>
          <td class="num">{{unitPrice}}</td>
          {{/if}}
          {{#if ../gstSplit}}<td class="num">{{cgstPct}}</td><td class="num">{{cgstAmt}}</td><td class="num">{{sgstPct}}</td><td class="num">{{sgstAmt}}</td>
          {{else if ../gstIgst}}<td class="num">{{igstPct}}</td><td class="num">{{igstAmt}}</td>
          {{else if ../showExtraColumn}}<td class="num">{{extra}}</td>{{/if}}
          <td class="num">{{amount}}</td>
        </tr>
        {{/each}}
        {{#each padRows}}
        <tr class="pad">{{#each ../padCells}}<td>{{#if @first}}&nbsp;{{/if}}</td>{{/each}}</tr>
        {{/each}}
      </tbody>
    </table>

    {{> brandBottom}}
    {{#if certification}}
    <div class="certify">
      {{#each certification}}<p{{#if @first}} class="quote"{{/if}}>{{this}}</p>{{/each}}
    </div>
    <div class="sign"><div class="box"><span class="line">Authorized Signature · {{companyName}}</span></div></div>
    {{/if}}
    {{> brandCredit}}
  </div>
</body>
</html>`,
  { noEscape: true, preventIndent: true },
);

/** The first details row: "Invoice Number" on an invoice, and so on. */
function numberLabelFor(title: string): string {
  const t = title.toUpperCase();
  if (t.includes('INVOICE')) return 'Invoice Number';
  if (t.includes('NOTE')) return 'Note Number';
  if (t.includes('RECEIPT')) return 'Receipt Number';
  if (t.includes('ORDER')) return 'Order Number';
  return 'Number';
}

/** Pairs, two to a row, for the shipment details grid. */
function pairs<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return rows;
}

export function buildDocumentLayoutHtml(model: DocumentLayoutViewModel): string {
  const variant = model.variant ?? 'standard';
  const gstColumns = variant === 'commercial' ? undefined : model.gstColumns;
  const showExtra = !gstColumns && variant !== 'commercial' && model.showExtraColumn;
  // Body cells per row, for the empty rows under the lines.
  const cellCount =
    (variant === 'service' ? 3 : 4) + (gstColumns === 'split' ? 4 : gstColumns === 'igst' ? 2 : showExtra ? 1 : 0) + 1;
  const padRows = Array.from({ length: model.padRowCount }, (_, i) => i);
  const companyName = escapeHtml(model.companyName);
  const e = (value: string | undefined) => escapeHtml(value ?? '');
  return DOCUMENT_LAYOUT_TEMPLATE({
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
    isService: variant === 'service',
    isCommercial: variant === 'commercial',
    gstColumns,
    gstSplit: gstColumns === 'split',
    gstIgst: gstColumns === 'igst',
    showExtraColumn: showExtra,
    numberLabel: numberLabelFor(model.documentTitle),
    bottom: brandBottom({
      comments: model.notes ? escapeHtml(model.notes) : '',
      terms: [model.paymentTerms, model.footerNote]
        .map((text) => text?.trim())
        .filter((text): text is string => Boolean(text))
        .map(escapeHtml)
        .join('\n'),
      totals: model.totals.map((row) => ({ label: escapeHtml(row.label), value: escapeHtml(row.value), grand: row.bold })),
    }),
    padRows,
    padCells: Array.from({ length: cellCount }, (_, i) => i),
    headers: Object.fromEntries(Object.entries({ ...DEFAULT_HEADERS, ...model.columnHeaders }).map(([k, v]) => [k, escapeHtml(v)])),
    companyName,
    documentTitle: escapeHtml(model.documentTitle),
    documentNumber: escapeHtml(model.documentNumber),
    documentDate: escapeHtml(model.documentDate),
    partyLabel: escapeHtml(model.partyLabel),
    partyName: escapeHtml(model.partyName),
    partyRows: labelLines(model.partyLines.map(escapeHtml)),
    metaRows: model.metaRows.map((row) => ({ label: escapeHtml(row.label), value: escapeHtml(row.value) })),
    shipmentPairs: model.shipmentRows?.length
      ? pairs(model.shipmentRows.map((row) => ({ label: escapeHtml(row.label), value: escapeHtml(row.value) || '—' })))
      : undefined,
    certification: model.certification?.length ? model.certification.map(escapeHtml) : undefined,
    lines: model.lines.map((line) => ({
      code: e(line.code),
      description: e(line.description),
      qty: e(line.qty),
      unitPrice: e(line.unitPrice),
      amount: e(line.amount),
      extra: e(line.extra),
      hsn: e(line.hsn),
      cgstPct: e(line.cgstPct),
      cgstAmt: e(line.cgstAmt),
      sgstPct: e(line.sgstPct),
      sgstAmt: e(line.sgstAmt),
      igstPct: e(line.igstPct),
      igstAmt: e(line.igstAmt),
    })),
    totals: model.totals.map((row) => ({ label: escapeHtml(row.label), value: escapeHtml(row.value), bold: row.bold })),
    notes: model.notes ? escapeHtml(model.notes) : undefined,
    footerNote: model.footerNote ? escapeHtml(model.footerNote) : undefined,
    einvoice: model.einvoice
      ? {
          irn: escapeHtml(model.einvoice.irn),
          ackNumber: escapeHtml(model.einvoice.ackNumber),
          ackDate: escapeHtml(model.einvoice.ackDate),
          qrDataUrl: model.einvoice.qrDataUrl,
          note: model.einvoice.note ? escapeHtml(model.einvoice.note) : undefined,
        }
      : undefined,
    extraColumnHeader: escapeHtml(model.extraColumnHeader),
  });
}
