import * as Handlebars from 'handlebars';
import { escapeHtml } from '../document-pdf.formatters';
import { BRAND, BRAND_FONT_STACK } from './brand-frame';

/**
 * An export invoice in the commercial invoice format: one ruled form with the shipper,
 * consignee and notify party down the left; the date, numbers, origin, destination,
 * route, terms, freight and marks down the right; the goods in tall columns (Quantity ·
 * Description · H.S. Number · Unit Price · Total Price); subtotal, handling, freight,
 * misc. and total; the exporter's certification and the export statement.
 *
 * Boxes the invoice has no figure for (B/L number, carrier, terms of sale, marks…) print
 * empty, to be filled in by hand as on the printed form.
 */
export type CommercialInvoiceLine = { qty: string; description: string; hsn: string; unitPrice: string; total: string };

export type CommercialInvoiceData = {
  invoiceNumber: string;
  date: string;
  customerPo: string;
  dateOfExport: string;
  countryOfOrigin: string;
  blAwbNumber: string;
  finalDestination: string;
  exportRoute: string;
  termsOfSale: string;
  termsOfPayment: string;
  freight?: 'PREPAID' | 'COLLECT' | null;
  marks: string;
  notifyParty: string[];
  /** Under the boxes, across the form: shipping bill, LUT, GSTIN / IEC. */
  references: string[];
  currency: string;
  lines: CommercialInvoiceLine[];
  subtotal: string;
  handling: string;
  freightCharge: string;
  misc: string;
  /** IGST and cess, when the export pays them (not under a letter of undertaking). */
  taxRows?: Array<{ label: string; value: string }>;
  total: string;
  certification: string;
  exportStatement: string[];
  endorsement?: string;
};

export type CommercialInvoiceViewModel = {
  companyName: string;
  companyLines: string[];
  brandingLogoUrl?: string | null;
  brandingInitials?: string | null;
  partyName: string;
  partyLines: string[];
  commercial: CommercialInvoiceData;
};

/** Height of the goods area on the first page, in px: the columns run down to the totals as on the form. */
const ITEMS_AREA_PX = 360;
const LINE_PX = 22;

// Every value is escaped by buildCommercialInvoiceHtml, so the template does not escape again.
const COMMERCIAL_TEMPLATE = Handlebars.compile(
  `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Commercial Invoice {{c.invoiceNumber}}</title>
  <style>
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    html, body { background: #fff; }
    body { font-family: ${BRAND_FONT_STACK}; color: #111827; margin: 0; padding: 9mm 10mm 8mm; font-size: 8.5pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .form { border: 1.4px solid #111827; }
    .lbl { display: block; font-size: 6.4pt; letter-spacing: 0.03em; text-transform: uppercase; color: #374151; margin-bottom: 2px; }
    .val { font-size: 8.6pt; line-height: 1.35; word-break: break-word; }
    .val strong { font-weight: 700; }
    .title { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; border-bottom: 1px solid #111827; padding: 5px 8px; }
    .title .brand { display: flex; align-items: center; gap: 7px; font-weight: 700; color: ${BRAND.navy}; font-size: 9pt; }
    .title .brand .mark { width: 26px; height: 26px; display: flex; align-items: center; justify-content: center; border: 1px solid ${BRAND.border}; border-radius: 5px; font-size: 8pt; overflow: hidden; }
    .title .brand .mark img { width: 100%; height: 100%; object-fit: contain; }
    .title h1 { margin: 0; font-size: 13pt; font-weight: 800; letter-spacing: 0.03em; color: ${BRAND.navy}; }
    .title .pages { justify-self: end; font-size: 9pt; }
    .title .pages u { display: inline-block; min-width: 22px; text-align: center; text-decoration: none; border-bottom: 1px solid #111827; }
    .top { display: grid; grid-template-columns: 1fr 14px 1fr; border-bottom: 1px solid #111827; }
    .top .col { display: flex; flex-direction: column; }
    .top .left { border-right: 1px solid #111827; }
    .top .right { border-left: 1px solid #111827; }
    .box { padding: 4px 6px; border-bottom: 1px solid #111827; }
    .box:last-child { border-bottom: none; }
    .left .box { min-height: 92px; }
    .left .box.notify { flex: 1; min-height: 104px; }
    .kv { display: grid; grid-template-columns: 1fr 1fr; }
    .kv .box { min-height: 37px; }
    .kv .box:nth-child(odd) { border-right: 1px solid #111827; }
    .freight { min-height: 40px; }
    .freight .opts { display: flex; gap: 46px; justify-content: center; margin-top: 2px; font-size: 6.6pt; text-transform: uppercase; }
    .freight .opt { display: flex; align-items: flex-end; gap: 5px; }
    .freight .tick { width: 20px; height: 17px; border: 1px solid #111827; display: flex; align-items: center; justify-content: center; font-size: 10pt; font-weight: 700; }
    .marks { flex: 1; min-height: 96px; }
    .strip { border-bottom: 1px solid #111827; padding: 4px 6px; min-height: 22px; font-size: 8pt; }
    .strip + .strip { min-height: 8px; padding: 0; }
    table.goods { width: 100%; border-collapse: collapse; table-layout: fixed; }
    table.goods th { font-size: 6.6pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; border-bottom: 1px solid #111827; border-right: 1px solid #111827; padding: 4px 5px; text-align: center; }
    table.goods th:first-child, table.goods th.desc { text-align: left; }
    table.goods th:last-child, table.goods td:last-child { border-right: none; }
    table.goods td { border-right: 1px solid #111827; padding: 4px 5px; vertical-align: top; font-size: 8.6pt; height: ${LINE_PX}px; }
    table.goods td.num { text-align: right; }
    table.goods td.center { text-align: center; }
    table.goods tr.fill td { height: auto; }
    .sums { display: grid; grid-template-columns: 1fr 15% 15.5%; border-top: 1px solid #111827; }
    .sums .cert { padding: 6px; display: flex; flex-direction: column; justify-content: flex-end; font-size: 7.6pt; text-transform: uppercase; }
    .sums .k, .sums .v { padding: 4px 6px; font-size: 7pt; text-transform: uppercase; border-left: 1px solid #111827; }
    .sums .v { text-align: right; font-size: 8.6pt; text-transform: none; font-weight: 600; }
    .sums .k.total, .sums .v.total { border-top: 1px solid #111827; border-bottom: 1px solid #111827; font-weight: 800; }
    .sums .v.total { font-size: 10pt; color: ${BRAND.navy}; }
    .export { padding: 16px 6px 6px; font-size: 7.2pt; text-transform: uppercase; line-height: 1.7; }
    .export p { margin: 0; }
    .sign { display: flex; justify-content: flex-end; padding: 18px 8px 8px; }
    .sign span { min-width: 200px; border-top: 1px solid #111827; padding-top: 3px; text-align: center; font-size: 7.6pt; }
    .credit { margin-top: 8px; text-align: center; font-size: 8pt; color: ${BRAND.navy}; opacity: 0.75; }
  </style>
</head>
<body>
  <div class="form">
    <div class="title">
      <div class="brand">{{#if logoUrl}}<span class="mark"><img src="{{logoUrl}}" alt="{{companyName}} logo" /></span>{{else}}{{#if initials}}<span class="mark">{{initials}}</span>{{/if}}{{/if}}<span>{{companyName}}</span></div>
      <h1>COMMERCIAL INVOICE</h1>
      <div class="pages">Page No. <u>1</u> of <u id="page-count">1</u> Pages</div>
    </div>
    <div class="top">
      <div class="col left">
        <div class="box"><span class="lbl">Shipper / Exporter</span><div class="val"><strong>{{companyName}}</strong>{{#each shipperLines}}<br />{{this}}{{/each}}</div></div>
        <div class="box"><span class="lbl">Consignee</span><div class="val"><strong>{{partyName}}</strong>{{#each consigneeLines}}<br />{{this}}{{/each}}</div></div>
        <div class="box notify"><span class="lbl">Notify Party / Intermediate Consignee</span><div class="val">{{#each c.notifyParty}}{{#unless @first}}<br />{{/unless}}{{this}}{{/each}}</div></div>
      </div>
      <div></div>
      <div class="col right">
        <div class="kv">
          <div class="box"><span class="lbl">Date</span><div class="val">{{c.date}}</div></div>
          <div class="box"><span class="lbl">Commercial Invoice No.</span><div class="val"><strong>{{c.invoiceNumber}}</strong></div></div>
          <div class="box"><span class="lbl">Customer P.O. Number</span><div class="val">{{c.customerPo}}</div></div>
          <div class="box"><span class="lbl">Date of Export</span><div class="val">{{c.dateOfExport}}</div></div>
          <div class="box"><span class="lbl">Country of Origin</span><div class="val">{{c.countryOfOrigin}}</div></div>
          <div class="box"><span class="lbl">B/L / AWB Number</span><div class="val">{{c.blAwbNumber}}</div></div>
          <div class="box"><span class="lbl">Final Destination</span><div class="val">{{c.finalDestination}}</div></div>
          <div class="box"><span class="lbl">Export Route / Carrier</span><div class="val">{{c.exportRoute}}</div></div>
          <div class="box"><span class="lbl">Terms of Sale</span><div class="val">{{c.termsOfSale}}</div></div>
          <div class="box"><span class="lbl">Terms of Payment</span><div class="val">{{c.termsOfPayment}}</div></div>
        </div>
        <div class="box freight"><span class="lbl">Freight:</span>
          <div class="opts">
            <span class="opt"><span class="tick">{{#if prepaid}}&#10003;{{/if}}</span>Prepaid</span>
            <span class="opt"><span class="tick">{{#if collect}}&#10003;{{/if}}</span>Collect</span>
          </div>
        </div>
        <div class="box marks"><span class="lbl">Marks:</span><div class="val">{{c.marks}}</div></div>
      </div>
    </div>
    <div class="strip">{{references}}</div>
    <div class="strip"></div>
    <table class="goods">
      <thead>
        <tr>
          <th style="width:10%">Quantity</th>
          <th class="desc">Description</th>
          <th style="width:16.5%">H.S. Number</th>
          <th style="width:15%">Unit Price</th>
          <th style="width:15.5%">Total Price ({{c.currency}})</th>
        </tr>
      </thead>
      <tbody>
        {{#each c.lines}}
        <tr><td class="center">{{this.qty}}</td><td>{{description}}</td><td class="center">{{hsn}}</td><td class="num">{{unitPrice}}</td><td class="num">{{total}}</td></tr>
        {{/each}}
        <tr class="fill"><td style="height: {{fillHeight}}px"></td><td></td><td></td><td></td><td></td></tr>
      </tbody>
    </table>
    <div class="sums">
      <div class="cert" style="grid-row: 1 / span {{sumSpan}}">{{c.certification}}</div>
      <div class="k">Subtotal</div><div class="v">{{c.subtotal}}</div>
      <div class="k">Handling</div><div class="v">{{c.handling}}</div>
      <div class="k">Freight</div><div class="v">{{c.freightCharge}}</div>
      <div class="k">Misc.</div><div class="v">{{c.misc}}</div>
      {{#each c.taxRows}}<div class="k">{{label}}</div><div class="v">{{value}}</div>{{/each}}
      <div class="k total">Total</div><div class="v total">{{c.total}}</div>
    </div>
    <div class="export">
      {{#each c.exportStatement}}<p>{{this}}</p>{{/each}}
      {{#if c.endorsement}}<p>{{c.endorsement}}</p>{{/if}}
    </div>
    <div class="sign"><span>Authorized Signature · {{companyName}}</span></div>
  </div>
  <p class="credit">Generated with SoftdigitIMS</p>
  <script>
    // The page count, once laid out: an A4 page is 1122.5 CSS px tall.
    (function () {
      var pages = Math.max(1, Math.ceil((document.documentElement.scrollHeight - 2) / 1122.5));
      document.getElementById('page-count').textContent = String(pages);
    })();
  </script>
</body>
</html>`,
  { noEscape: true },
);

export function buildCommercialInvoiceHtml(model: CommercialInvoiceViewModel): string {
  const c = model.commercial;
  const e = (value: string | undefined | null) => escapeHtml(value ?? '');
  const lines = c.lines.map((line) => ({
    qty: e(line.qty),
    description: e(line.description),
    hsn: e(line.hsn),
    unitPrice: e(line.unitPrice),
    total: e(line.total),
  }));
  return COMMERCIAL_TEMPLATE({
    companyName: e(model.companyName),
    logoUrl: model.brandingLogoUrl ?? null,
    initials: e(model.brandingInitials),
    partyName: e(model.partyName),
    shipperLines: model.companyLines.map(e).filter(Boolean),
    consigneeLines: model.partyLines.map(e).filter(Boolean),
    prepaid: c.freight === 'PREPAID',
    collect: c.freight === 'COLLECT',
    references: c.references.map(e).filter(Boolean).join(' · '),
    sumSpan: 5 + (c.taxRows?.length ?? 0),
    fillHeight: Math.max(24, ITEMS_AREA_PX - lines.length * LINE_PX),
    c: {
      ...c,
      invoiceNumber: e(c.invoiceNumber),
      date: e(c.date),
      customerPo: e(c.customerPo),
      dateOfExport: e(c.dateOfExport),
      countryOfOrigin: e(c.countryOfOrigin),
      blAwbNumber: e(c.blAwbNumber),
      finalDestination: e(c.finalDestination),
      exportRoute: e(c.exportRoute),
      termsOfSale: e(c.termsOfSale),
      termsOfPayment: e(c.termsOfPayment),
      marks: e(c.marks),
      notifyParty: c.notifyParty.map(e).filter(Boolean),
      currency: e(c.currency),
      lines,
      subtotal: e(c.subtotal),
      handling: e(c.handling),
      freightCharge: e(c.freightCharge),
      misc: e(c.misc),
      taxRows: (c.taxRows ?? []).map((row) => ({ label: e(row.label), value: e(row.value) })),
      total: e(c.total),
      certification: e(c.certification),
      exportStatement: c.exportStatement.map(e),
      endorsement: c.endorsement ? e(c.endorsement) : undefined,
    },
  });
}
