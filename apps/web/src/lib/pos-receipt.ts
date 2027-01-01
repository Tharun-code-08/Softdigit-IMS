import type { ReceiptFormat } from '@/hooks/use-pos-profiles';

/** One line of the bill, as a tax invoice shows it. `net` is the value before tax, after discount. */
export type ReceiptLine = {
  description: string;
  hsn?: string | null;
  quantity: number;
  /** Price of one unit, before tax. */
  rate: number;
  discount?: number;
  /** Before tax, after discount. */
  amount: number;
  /** Combined GST %, e.g. 18. */
  taxRate?: number;
  taxAmount?: number;
  /** Net plus tax. */
  total?: number;
  free?: boolean;
};

/** The selling business, as the server returned it with the sale. */
export type ReceiptSeller = {
  name: string;
  tradeName?: string | null;
  shopName?: string | null;
  address?: string | null;
  gstin?: string | null;
  pan?: string | null;
};

/** The buyer, when the sale is to a named customer (not a walk-in). */
export type ReceiptBuyer = {
  name: string;
  address?: string | null;
  shippingAddress?: string | null;
  gstin?: string | null;
  phone?: string | null;
};

/** B4a: a POS sale's receipt, printed from the till in its profile's format. */
export type Receipt = {
  shopName: string;
  invoiceNumber: string;
  date: string;
  customerName: string | null;
  lines: ReceiptLine[];
  beforeTax: number;
  tax: number;
  total: number;
  method: string;
  footer: string | null;
  format: ReceiptFormat;
  seller?: ReceiptSeller | null;
  buyer?: ReceiptBuyer | null;
  /** The sales order the till created for the sale. */
  orderNumber?: string | null;
  /** The parcel timing the sale is for, e.g. "Lunch (12:30 PM – 1:30 PM)". */
  timing?: string | null;
  /** CGST + SGST within the state, IGST across states. */
  taxType?: 'CGST+SGST' | 'IGST';
  /** Cash handed over, and what was given back. */
  amountReceived?: number;
  change?: number;
};

const WIDTH: Record<ReceiptFormat, string> = { A4: '190mm', THERMAL_80: '72mm', THERMAL_58: '48mm' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** A price per unit: up to four decimals when it has them. */
const rate = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const rupees = (n: number) => `₹${money(n)}`;
const pct = (n: number) => `${Number(n.toFixed(2))}%`;

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10].toLowerCase()}` : '');
}

function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ');
}

/** Whole rupees in the Indian system (crore, lakh, thousand). */
function wholeInWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 1_00_00_000);
  const lakh = Math.floor((n % 1_00_00_000) / 1_00_000);
  const thousand = Math.floor((n % 1_00_000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${wholeInWords(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(' ');
}

/** "Eight Hundred Twenty-nine only", with paise when there are any. */
export function amountInWords(amount: number): string {
  const paiseTotal = Math.round(Math.abs(amount) * 100);
  const whole = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  return `${wholeInWords(whole)}${paise ? ` and ${belowHundred(paise)} Paise` : ''} only`;
}

/** The bill as a printable page: a tax invoice on A4, the same details stacked on 80 mm and 58 mm rolls. */
export function receiptHtml(r: Receipt): string {
  const small = r.format !== 'A4';
  const taxType = r.taxType ?? 'CGST+SGST';
  const seller: ReceiptSeller = r.seller ?? { name: r.shopName };
  const buyerName = r.buyer?.name ?? r.customerName;
  const lineTotal = (l: ReceiptLine) => (l.free ? 0 : l.total ?? l.amount + (l.taxAmount ?? 0));

  const sellerBlock = [
    `<div class="label">Sold By :</div>`,
    `<div class="strong">${esc(seller.name)}</div>`,
    seller.tradeName && seller.tradeName !== seller.name ? `<div>${esc(seller.tradeName)}</div>` : '',
    seller.shopName && seller.shopName !== seller.name ? `<div>${esc(seller.shopName)}</div>` : '',
    seller.address ? `<div>${esc(seller.address)}</div>` : '',
    seller.pan ? `<div><span class="strong">PAN No:</span> ${esc(seller.pan)}</div>` : '',
    seller.gstin ? `<div><span class="strong">GST Registration No:</span> ${esc(seller.gstin)}</div>` : '',
  ].join('');

  const buyerBlock = buyerName
    ? [
        `<div class="label">Billing Address :</div>`,
        `<div class="strong">${esc(buyerName)}</div>`,
        r.buyer?.address ? `<div>${esc(r.buyer.address)}</div>` : '',
        r.buyer?.phone ? `<div>Phone: ${esc(r.buyer.phone)}</div>` : '',
        r.buyer?.gstin ? `<div>GSTIN: ${esc(r.buyer.gstin)}</div>` : '',
        r.buyer?.shippingAddress ? `<div class="label gap">Shipping Address :</div><div>${esc(r.buyer.shippingAddress)}</div>` : '',
      ].join('')
    : `<div class="label">Billing Address :</div><div>Walk-in customer</div>`;

  const orderBlock = [
    r.orderNumber ? `<div><span class="strong">Order Number:</span> ${esc(r.orderNumber)}</div>` : '',
    r.timing ? `<div><span class="strong">Timing:</span> ${esc(r.timing)}</div>` : '',
    `<div><span class="strong">Order Date:</span> ${esc(r.date)}</div>`,
  ].join('');
  const invoiceBlock = [
    `<div><span class="strong">Invoice Number :</span> ${esc(r.invoiceNumber)}</div>`,
    `<div><span class="strong">Invoice Date :</span> ${esc(r.date)}</div>`,
  ].join('');

  const totalTax = r.tax;
  const items = small
    ? r.lines
        .map((l, i) => {
          const detail = l.free
            ? `${l.quantity} × free`
            : `${l.quantity} × ${rate(l.rate)}${l.discount ? ` − ${money(l.discount)}` : ''} = ${money(l.amount)}`;
          const tax = l.free ? '' : `<br><span class="muted">${taxType} ${pct(l.taxRate ?? 0)}: ${money(l.taxAmount ?? 0)}</span>`;
          return `<tr><td>${i + 1}. ${esc(l.description)}${l.hsn ? `<br><span class="muted">HSN: ${esc(l.hsn)}</span>` : ''}<br><span class="muted">${detail}</span>${tax}</td><td class="r">${money(lineTotal(l))}</td></tr>`;
        })
        .join('')
    : r.lines
        .map(
          (l, i) =>
            `<tr><td class="c">${i + 1}</td><td>${esc(l.description)}${l.free ? ' (free)' : ''}${l.hsn ? `<br><span class="muted">HSN: ${esc(l.hsn)}</span>` : ''}</td>` +
            `<td class="r">${rupees(l.free ? 0 : l.rate)}</td><td class="r">${rupees(l.discount ?? 0)}</td><td class="c">${l.quantity}</td>` +
            `<td class="r">${rupees(l.free ? 0 : l.amount)}</td><td class="c">${pct(l.taxRate ?? 0)}</td><td class="c">${taxType}</td>` +
            `<td class="r">${rupees(l.free ? 0 : l.taxAmount ?? 0)}</td><td class="r">${rupees(lineTotal(l))}</td></tr>`,
        )
        .join('');

  const table = small
    ? `<table class="items">${items}</table>
<div class="rule"></div>
<table>
<tr><td>Before tax</td><td class="r">${money(r.beforeTax)}</td></tr>
<tr><td>${taxType}</td><td class="r">${money(totalTax)}</td></tr>
<tr class="total"><td>TOTAL</td><td class="r">${rupees(r.total)}</td></tr>
</table>`
    : `<table class="grid">
<thead><tr><th>Sl. No</th><th>Description</th><th>Unit Price</th><th>Discount</th><th>Qty</th><th>Net Amount</th><th>Tax Rate</th><th>Tax Type</th><th>Tax Amount</th><th>Total Amount</th></tr></thead>
<tbody>${items}</tbody>
<tfoot><tr class="total"><td colspan="5">TOTAL:</td><td class="r">${rupees(r.beforeTax)}</td><td></td><td></td><td class="r">${rupees(totalTax)}</td><td class="r">${rupees(r.total)}</td></tr></tfoot>
</table>`;

  const paidRows = [
    `<tr><td>Paid by</td><td class="r">${esc(r.method)}</td></tr>`,
    `<tr><td>Amount received</td><td class="r">${rupees(r.amountReceived ?? r.total)}</td></tr>`,
    `<tr class="strong"><td>Change returned</td><td class="r">${rupees(r.change ?? 0)}</td></tr>`,
  ].join('');

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.invoiceNumber)}</title><style>
@page { size: ${r.format === 'A4' ? 'A4' : `${WIDTH[r.format]} auto`}; margin: ${small ? '2mm' : '10mm'}; }
body { font-family: ${small ? 'ui-monospace, monospace' : 'system-ui, sans-serif'}; font-size: ${small ? '10.5px' : '12px'}; width: ${WIDTH[r.format]}; margin: 0 auto; color: #000; }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; ${small ? 'flex-direction: column; align-items: center; text-align: center;' : ''} }
.brand { font-size: ${small ? '13px' : '20px'}; font-weight: 700; }
.doc { text-align: ${small ? 'center' : 'right'}; font-weight: 600; }
.cols { display: ${small ? 'block' : 'flex'}; justify-content: space-between; gap: 16px; margin-top: 10px; }
.cols > div { ${small ? 'margin-top: 6px;' : 'flex: 1;'} }
.cols > div + div { text-align: ${small ? 'left' : 'right'}; }
.label { font-weight: 700; } .gap { margin-top: 6px; } .strong { font-weight: 700; }
.c { text-align: center; } .r { text-align: right; white-space: nowrap; } .muted { color: #444; font-size: 0.9em; }
table { width: 100%; border-collapse: collapse; } td { padding: 2px 0; vertical-align: top; }
.grid { margin-top: 12px; } .grid th, .grid td { border: 1px solid #000; padding: 4px; font-size: 11px; }
.grid th { background: #eee; font-weight: 600; } .grid tfoot td { font-weight: 700; }
.items td { padding: 3px 0; }
.rule { border-top: 1px dashed #000; margin: 6px 0; } .total td { font-weight: bold; font-size: 1.05em; }
.words { margin-top: 10px; border: ${small ? 'none' : '1px solid #000'}; padding: ${small ? '0' : '6px'}; }
.sign { margin-top: ${small ? '10px' : '16px'}; text-align: right; } .sign .space { height: ${small ? '18px' : '36px'}; }
.pay { margin-top: 8px; }
</style></head><body>
<div class="head"><div class="brand">${esc(seller.tradeName || seller.name)}</div><div class="doc">Tax Invoice/Bill of Supply/Cash Memo<br><span class="muted">(Original for Recipient)</span></div></div>
<div class="cols"><div>${sellerBlock}</div><div>${buyerBlock}</div></div>
<div class="cols"><div>${orderBlock}</div><div>${invoiceBlock}</div></div>
${small ? '<div class="rule"></div>' : ''}
${table}
<div class="words"><span class="strong">Amount in Words:</span><br>${esc(amountInWords(r.total))}</div>
<div class="rule"></div>
<table class="pay">${paidRows}</table>
<div class="sign"><div class="strong">For ${esc(seller.name)}:</div><div class="space"></div><div>Authorized Signatory</div></div>
${r.footer ? `<div class="rule"></div><div class="c">${esc(r.footer)}</div>` : ''}
</body></html>`;
}

/** Opens the receipt and the browser's print dialog. */
export function printReceipt(r: Receipt) {
  const w = window.open('', '_blank', 'width=820,height=900');
  if (!w) return false;
  w.document.write(receiptHtml(r));
  w.document.close();
  w.focus();
  w.print();
  return true;
}
