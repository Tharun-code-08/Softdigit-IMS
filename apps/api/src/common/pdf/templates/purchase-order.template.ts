import * as Handlebars from 'handlebars';
import { BRAND_FRAME_CSS, brandBottom, brandFrame, labelLines } from './brand-frame';

export type PurchaseOrderPdfLine = {
  code: string;
  description: string;
  /** HSN/SAC code of the product; empty for a service line or a product without one. */
  hsn?: string;
  qty: string;
  unitPrice: string;
  taxPercent: string;
  taxAmount: string;
  total: string;
};

export type PurchaseOrderPdfViewModel = {
  poNumber: string;
  designHeader?: string;
  footerNote?: string;
  poDate: string;
  buyerName: string;
  buyerLines: string[];
  brandingLogoUrl?: string | null;
  brandingInitials?: string | null;
  supplierTitle: string;
  supplierLines: string[];
  deliveryLines: string[];
  deliveryDate: string;
  paymentTerms: string;
  requestedBy: string;
  department: string;
  lines: PurchaseOrderPdfLine[];
  padRowCount: number;
  specialInstructions: string;
  totalNet: string;
  delivery: string;
  taxTotal: string;
  /** CGST + SGST, or IGST for a supplier in another state; empty when there is no GST. */
  gstBreakup?: Array<{ label: string; value: string }>;
  buyerGstin?: string | null;
  supplierGstin?: string | null;
  grandTotal: string;
};

// The PO builder passes raw values: Handlebars escapes them here (default behaviour).
const PURCHASE_ORDER_TEMPLATE = Handlebars.compile(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Purchase Order {{poNumber}}</title>
  <style>${BRAND_FRAME_CSS}
    .info td.span { padding: 0; }
    .authorised { margin-top: 18px; display: flex; justify-content: flex-end; }
    .authorised .line { display: inline-block; min-width: 190px; border-top: 1px solid #8796ab; padding-top: 4px; font-size: 9pt; color: #5b6b80; text-align: right; }
  </style>
</head>
<body>
  {{> brandHeader}}
  <div class="page">
    <div class="party-heading">Supplier:</div>
    <table class="info">
      <tr>
        <td>
          <table class="rows">
            <tr><td class="k">PO Number:</td><td class="v">{{poNumber}}</td></tr>
            <tr><td class="k">Date:</td><td class="v">{{poDate}}</td></tr>
            <tr><td class="k">Delivery Date:</td><td class="v">{{deliveryDate}}</td></tr>
            <tr><td class="k">Payment Terms:</td><td class="v">{{paymentTerms}}</td></tr>
            {{#if requestedBy}}<tr><td class="k">Requested By:</td><td class="v">{{requestedBy}}</td></tr>{{/if}}
            {{#if department}}<tr><td class="k">Department:</td><td class="v">{{department}}</td></tr>{{/if}}
          </table>
        </td>
        <td>
          <table class="rows">
            <tr><td class="k">Name:</td><td class="v party-name">{{supplierTitle}}</td></tr>
            {{#each supplierRows}}<tr><td class="k">{{#if label}}{{label}}:{{/if}}</td><td class="v">{{value}}</td></tr>{{/each}}
          </table>
        </td>
      </tr>
      {{#if hasDelivery}}
      <tr>
        <td colspan="2" class="span">
          <table class="rows">
            <tr><td class="k" style="width:19%">Deliver To:</td><td class="v">{{deliveryText}}</td></tr>
          </table>
        </td>
      </tr>
      {{/if}}
    </table>

    <table class="items">
      <thead>
        <tr>
          <th style="width:8%">Quantity</th>
          <th style="width:12%">Item #</th>
          <th class="left">Description</th>
          <th style="width:9%">HSN/SAC</th>
          <th style="width:12%">Unit Price</th>
          <th style="width:7%">GST %</th>
          <th style="width:11%">GST Amt</th>
          <th style="width:13%">Amount</th>
        </tr>
      </thead>
      <tbody>
        {{#each lines}}
        <tr>
          <td class="center">{{this.qty}}</td>
          <td>{{code}}</td>
          <td>{{description}}</td>
          <td class="center">{{hsn}}</td>
          <td class="num">{{unitPrice}}</td>
          <td class="num">{{taxPercent}}</td>
          <td class="num">{{taxAmount}}</td>
          <td class="num">{{total}}</td>
        </tr>
        {{/each}}
        {{#each padRows}}
        <tr class="pad"><td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
        {{/each}}
      </tbody>
    </table>

    {{> brandBottom}}

    <div class="authorised"><span class="line">Authorised by · {{buyerName}}</span></div>
    {{> brandCredit}}
  </div>
</body>
</html>`, { preventIndent: true });

export function buildPurchaseOrderHtml(data: PurchaseOrderPdfViewModel): string {
  const deliveryText = data.deliveryLines.map((line) => line.trim()).filter(Boolean).join(', ');
  return PURCHASE_ORDER_TEMPLATE({
    ...data,
    frame: brandFrame({
      companyName: data.buyerName,
      companyLines: data.buyerLines,
      title: 'Purchase Order',
      logoUrl: data.brandingLogoUrl,
      initials: data.brandingInitials,
      designHeader: data.designHeader,
      watermark: true,
    }),
    supplierRows: labelLines(data.supplierLines),
    bottom: brandBottom({
      comments: data.specialInstructions,
      terms: [data.paymentTerms && data.paymentTerms !== '—' ? `Payment terms: ${data.paymentTerms}` : '', data.footerNote ?? '']
        .map((text) => text.trim())
        .filter(Boolean)
        .join('\n'),
      totals: [
        { label: 'Subtotal', value: data.totalNet },
        { label: 'Delivery', value: data.delivery },
        ...(data.gstBreakup?.length ? data.gstBreakup : [{ label: 'GST', value: data.taxTotal }]),
        { label: 'TOTAL', value: data.grandTotal, grand: true },
      ],
    }),
    hasDelivery: deliveryText.length > 0,
    deliveryText,
    padRows: Array.from({ length: data.padRowCount }, () => ({})),
  });
}
