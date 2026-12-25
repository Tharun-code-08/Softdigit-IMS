import * as Handlebars from 'handlebars';

/**
 * The shared look of every document PDF (invoices, quotations, sales and purchase
 * orders, receipts, issues, returns, bills, payments), following the house invoice
 * format (the service invoice template):
 *
 *   ┌────────────────────────────────────────────────────────┐
 *   │            [logo]  TAX INVOICE                         │  ← title banner
 *   └────────────────────────────────────────────────────────┘
 *                       Company Name
 *   │ Street: …                  │ Phone: …                  │
 *   │ City, State, PIN: …        │ Email: …                  │
 *   │ GSTIN: …                   │ Website: …                │
 *                         Bill To:
 *   │ Invoice Number: …          │ Name: …                   │
 *   │ Date: …                    │ Street: …                 │
 *   ┌───────────────────────┬────────┬──────────┬──────────┐
 *   │ Description           │ Qty    │ Rate     │ Amount   │  ← striped rows
 *   ├───────────────────────┴────────┼──────────┼──────────┤
 *   │ Comments or Special            │ Subtotal │          │
 *   │ Instructions                   │ Tax      │          │
 *   │ Payment is due within N days.  │ TOTAL    │ ▇▇▇▇▇▇▇▇ │
 *                Generated with SoftdigitIMS
 *
 * In the app's typeface and colours, with the company's own logo, name and details
 * from its branding.
 */
export const BRAND = {
  navy: '#153b70',
  accent: '#d6e2f1',
  accentStrong: '#b9cce6',
  border: '#9db4d4',
  rowA: '#dfe6f0',
  rowB: '#ffffff',
  cell: '#f1f5fb',
  text: '#1f2937',
  muted: '#5b6b80',
  line: '#8796ab',
  totalLabel: '#9aa8bb',
  totalValue: '#c9d3e0',
  totalBg: '#153b70',
} as const;

/** The app's typeface (SF Pro), with the same fallbacks as the web app. */
export const BRAND_FONT_STACK =
  "'SF Pro Text', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export const BRAND_FRAME_CSS = `
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    html, body { background: #fff; }
    body {
      font-family: ${BRAND_FONT_STACK};
      font-size: 9.5pt;
      color: ${BRAND.text};
      margin: 0;
      padding: 11mm 13mm 10mm;
      position: relative;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .design-header { margin: 0 0 6px; font-size: 9pt; color: ${BRAND.muted}; }
    .watermark { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 0; }
    .watermark img { width: 55%; max-height: 55%; object-fit: contain; opacity: 0.05; }
    .page { position: relative; z-index: 1; }

    /* Title banner: the logo beside the document's name, across the page. */
    .banner { display: flex; align-items: center; justify-content: center; gap: 18px; background: ${BRAND.accentStrong}; padding: 12px 18px; min-height: 76px; }
    .banner .mark { width: 54px; height: 54px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; border-radius: 9px; color: ${BRAND.navy}; font-weight: 800; font-size: 17pt; overflow: hidden; }
    .banner .mark.boxed { border: 2px solid ${BRAND.navy}; background: rgba(255, 255, 255, 0.55); }
    .banner .mark img { width: 100%; height: 100%; object-fit: contain; }
    .banner .mark svg { width: 46px; height: 46px; }
    .banner .title { font-size: 28pt; font-weight: 800; letter-spacing: 0.01em; line-height: 1.05; color: ${BRAND.navy}; text-transform: uppercase; text-align: center; }

    /* Company name, then its details as labelled cells, two to a row. */
    .co-name { text-align: center; font-size: 19pt; font-weight: 700; color: ${BRAND.navy}; margin: 12px 0 8px; word-break: break-word; }
    .co-details { width: 100%; border-collapse: collapse; table-layout: fixed; margin-bottom: 10px; }
    .co-details td { border: 1px solid ${BRAND.line}; padding: 5px 8px; font-size: 8.8pt; vertical-align: top; word-break: break-word; }
    .co-details .k { color: ${BRAND.muted}; margin-right: 4px; }

    /* "Bill To" block: document details on the left, the other party on the right. */
    .party-heading { text-align: center; font-size: 15pt; font-weight: 700; color: ${BRAND.navy}; margin: 4px 0 6px; }
    .info { width: 100%; border-collapse: collapse; margin-bottom: 12px; table-layout: fixed; }
    .info td { border: 1px solid ${BRAND.line}; padding: 0; vertical-align: top; }
    .info .rows { width: 100%; border-collapse: collapse; }
    .info .rows td { border: none; border-bottom: 1px solid ${BRAND.line}; padding: 5px 8px; font-size: 9pt; }
    .info .rows tr:last-child td { border-bottom: none; }
    .info .rows td.k { width: 38%; color: ${BRAND.muted}; white-space: nowrap; }
    .info .rows td.v { font-weight: 600; word-break: break-word; }
    .info .party-name { font-weight: 700; }

    /* Line items: tinted header, striped rows with ruled lines. */
    .items { width: 100%; border-collapse: collapse; }
    .items th { background: ${BRAND.accentStrong}; color: ${BRAND.navy}; font-weight: 600; font-size: 8.5pt; padding: 5px 6px; border: 1px solid ${BRAND.line}; text-align: center; }
    .items th.left { text-align: left; }
    .items td { border: 1px solid ${BRAND.line}; padding: 4px 6px; font-size: 9pt; vertical-align: top; }
    .items tbody tr:nth-child(odd) td { background: ${BRAND.rowA}; }
    .items tbody tr:nth-child(even) td { background: ${BRAND.rowB}; }
    .items td.num, .items th.num { text-align: right; }
    .items td.center { text-align: center; }
    .items tr.pad td { height: 20px; }
    .items .sub { margin-top: 2px; font-size: 7.5pt; color: ${BRAND.muted}; }

    /* Bottom: comments, then the payment line, beside the totals; TOTAL sits level with the payment line. */
    .bottom { display: grid; grid-template-columns: 1fr 19% 19%; border: 1px solid ${BRAND.line}; border-top: none; }
    .bottom .comments { grid-column: 1; border-right: 1px solid ${BRAND.line}; padding: 6px 8px; font-size: 9pt; min-height: 58px; }
    .bottom .comments .label { margin-bottom: 4px; color: ${BRAND.text}; }
    .bottom .comments .body { font-size: 8.8pt; line-height: 1.45; white-space: pre-wrap; }
    .bottom .comments .body p { margin: 0 0 4px; }
    .bottom .comments .body .lbl { font-weight: 700; }
    .bottom .terms { grid-column: 1; border-top: 1px solid ${BRAND.line}; border-right: 1px solid ${BRAND.line}; padding: 7px 8px; font-size: 9pt; white-space: pre-wrap; align-self: stretch; }
    .bottom .tk { grid-column: 2; display: flex; align-items: center; justify-content: center; background: ${BRAND.totalLabel}; color: #fff; text-align: center; font-weight: 600; font-size: 9pt; padding: 7px 6px; border-bottom: 1px solid #fff; }
    .bottom .tv { grid-column: 3; display: flex; align-items: center; justify-content: flex-end; background: ${BRAND.totalValue}; text-align: right; font-weight: 600; font-size: 9pt; padding: 7px 8px; border-bottom: 1px solid #fff; }
    .bottom .tk.grand { background: ${BRAND.totalBg}; font-size: 10.5pt; font-weight: 800; letter-spacing: 0.04em; }
    .bottom .tv.grand { background: ${BRAND.totalBg}; color: #fff; font-size: 10.5pt; font-weight: 800; }

    .sign { display: flex; justify-content: flex-end; align-items: flex-end; gap: 14px; margin-top: 18px; }
    .sign .seal { max-height: 60px; max-width: 60px; object-fit: contain; opacity: 0.9; }
    .sign .box { text-align: right; font-size: 9pt; color: ${BRAND.muted}; }
    .sign .box img { display: block; max-height: 44px; max-width: 150px; object-fit: contain; margin: 0 0 4px auto; }
    .sign .line { display: inline-block; min-width: 170px; border-top: 1px solid ${BRAND.line}; padding-top: 4px; }
    .credit { margin-top: 18px; text-align: center; font-size: 8.5pt; color: ${BRAND.navy}; opacity: 0.75; }
`;

/** Shown in the banner when the company has neither a logo nor initials: a bill with a rupee sign. */
const DOCUMENT_ICON = `<svg viewBox="0 0 48 48" fill="none" stroke="${BRAND.navy}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5h18l8 8v30H12z"/><path d="M30 5v8h8"/><path d="M19 21h12M19 26h12M24 26c4 0 6-2 6-5M24 26l6 9"/></svg>`;

/**
 * Header: the title banner with the logo, the company name, and its details in a
 * labelled two-column table. Expects `frame` built by brandFrame().
 */
const HEADER_PARTIAL = `
  {{#if frame.watermarkUrl}}<div class="watermark"><img src="{{frame.watermarkUrl}}" alt="" /></div>{{/if}}
  {{#if frame.designHeader}}<p class="design-header">{{frame.designHeader}}</p>{{/if}}
  <div class="banner">
    {{#if frame.logoUrl}}<div class="mark"><img src="{{frame.logoUrl}}" alt="{{frame.companyName}} logo" /></div>{{else}}{{#if frame.initials}}<div class="mark boxed">{{frame.initials}}</div>{{else}}<div class="mark">${DOCUMENT_ICON}</div>{{/if}}{{/if}}
    <div class="title">{{frame.title}}</div>
  </div>
  <div class="co-name">{{frame.companyName}}</div>
  {{#if frame.detailRows.length}}
  <table class="co-details">
    {{#each frame.detailRows}}<tr>{{#each this}}<td>{{#if label}}<span class="k">{{label}}:</span>{{/if}}{{value}}</td>{{/each}}</tr>{{/each}}
  </table>
  {{/if}}`;

/**
 * Comments and the payment line on the left, the totals on the right. Expects `bottom`
 * built by brandBottom(). TOTAL lines up with the payment line, as in the format.
 */
const BOTTOM_PARTIAL = `
    <div class="bottom">
      <div class="comments" style="grid-row: 1 / span {{bottom.commentSpan}}">
        <div class="label">Comments or Special Instructions:</div>
        <div class="body">{{bottom.comments}}</div>
      </div>
      {{#if bottom.hasTerms}}<div class="terms" style="grid-row: {{bottom.termsRow}}">{{bottom.terms}}</div>{{/if}}
      {{#each bottom.totals}}<div class="tk{{#if grand}} grand{{/if}}" style="grid-row: {{row}}">{{label}}</div><div class="tv{{#if grand}} grand{{/if}}" style="grid-row: {{row}}">{{value}}</div>{{/each}}
    </div>`;

/** Footer credit, under every document. */
const CREDIT_PARTIAL = `<p class="credit">Generated with SoftdigitIMS</p>`;

/**
 * For templates that leave the escaping to Handlebars. It compiles a partial once, with the options of the first
 * template that uses it, so these templates cannot share the partials of those with `noEscape`.
 */
export const escapingHandlebars = Handlebars.create();

for (const handlebars of [Handlebars, escapingHandlebars]) {
  handlebars.registerPartial('brandHeader', HEADER_PARTIAL);
  handlebars.registerPartial('brandBottom', BOTTOM_PARTIAL);
  handlebars.registerPartial('brandCredit', CREDIT_PARTIAL);
}

export type LabelledLine = { label: string; value: string };

export type BrandFrame = {
  companyName: string;
  logoUrl?: string | null;
  initials?: string | null;
  watermarkUrl?: string | null;
  designHeader?: string;
  title: string;
  /** The company's details, two to a row: address and tax details on the left, contacts on the right. */
  detailRows: LabelledLine[][];
};

/**
 * Kept for callers that still split a title over two lines: "TAX INVOICE" becomes TAX /
 * INVOICE, and a three-word title keeps its last word on the second line.
 */
export function splitTitle(title: string): { titleTop: string; titleBottom?: string } {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { titleTop: words[0] ?? '' };
  return { titleTop: words.slice(0, -1).join(' '), titleBottom: words[words.length - 1] };
}

const CONTACT_LABELS = new Set(['Phone', 'Email', 'Website', 'Fax']);

/**
 * Address and contact lines as the format's labelled cells: "Phone: 044 …" keeps its
 * label (Tel and Mobile read as Phone), an email address or web address gets one, and
 * the plain address lines become Street, then City, State, PIN (any after that are
 * continuation lines without a label).
 */
export function labelLines(lines: string[]): LabelledLine[] {
  const labelled = lines
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line): LabelledLine | { address: string } => {
      const match = /^([A-Za-z][A-Za-z ./]{0,24}):\s*(.+)$/.exec(line);
      if (match && !/^https?$/i.test(match[1])) {
        const raw = match[1].trim();
        const label = /^(tel|telephone|mobile|ph|phone no\.?)$/i.test(raw) ? 'Phone' : /^e-?mail$/i.test(raw) ? 'Email' : raw;
        return { label, value: match[2].trim() };
      }
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(line)) return { label: 'Email', value: line };
      if (/^(https?:\/\/|www\.)/i.test(line)) return { label: 'Website', value: line };
      return { address: line };
    });
  // A single address line may be the street or only the city: it reads as "Address".
  const addressCount = labelled.filter((line) => 'address' in line).length;
  let addressLine = 0;
  return labelled.map((line) => {
    if (!('address' in line)) return line;
    addressLine += 1;
    if (addressCount === 1) return { label: 'Address', value: line.address };
    if (addressLine === 1) return { label: 'Street', value: line.address };
    if (addressLine === 2) return { label: 'City, State, PIN', value: line.address };
    return { label: '', value: line.address };
  });
}

/** The company's details two to a row: address and tax details down the left, contacts down the right. */
function detailRows(lines: string[]): LabelledLine[][] {
  const labelled = labelLines(lines);
  const left = labelled.filter((line) => !CONTACT_LABELS.has(line.label));
  const right = labelled.filter((line) => CONTACT_LABELS.has(line.label));
  const rows: LabelledLine[][] = [];
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    rows.push([left[i] ?? { label: '', value: '' }, right[i] ?? { label: '', value: '' }]);
  }
  return rows;
}

/**
 * The header's data, from the values a template already has. Text arrives escaped when
 * the template renders without escaping (its builder escapes itself).
 */
export function brandFrame(args: {
  companyName: string;
  companyLines: string[];
  title: string;
  logoUrl?: string | null;
  initials?: string | null;
  designHeader?: string;
  /** Shows the logo faintly behind the page. */
  watermark?: boolean;
}): BrandFrame {
  return {
    companyName: args.companyName,
    logoUrl: args.logoUrl ?? null,
    initials: args.initials ?? null,
    watermarkUrl: args.watermark && args.logoUrl ? args.logoUrl : null,
    designHeader: args.designHeader,
    title: args.title.trim(),
    detailRows: detailRows(args.companyLines),
  };
}

export type BrandBottom = {
  comments: string;
  terms: string;
  hasTerms: boolean;
  commentSpan: number;
  termsRow: number;
  totals: Array<{ label: string; value: string; grand?: boolean; row: number }>;
};

/**
 * The bottom block's grid. Totals take a row each on the right; the comments span the
 * rows above the last, and the payment / terms line takes the last row, level with TOTAL.
 */
export function brandBottom(args: {
  comments?: string;
  terms?: string;
  totals: Array<{ label: string; value: string; grand?: boolean }>;
}): BrandBottom {
  const count = args.totals.length;
  const terms = (args.terms ?? '').trim();
  const hasTerms = terms.length > 0;
  const termsRow = Math.max(2, count);
  const commentSpan = hasTerms ? termsRow - 1 : Math.max(1, count);
  return {
    comments: args.comments ?? '',
    terms,
    hasTerms,
    commentSpan,
    termsRow,
    totals: args.totals.map((row, index) => ({ ...row, row: index + 1 })),
  };
}
