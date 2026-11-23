import type { ReceiptFormat } from '@/hooks/use-pos-profiles';

/** B4a: a POS sale's receipt, printed from the till in its profile's format. */
export type Receipt = {
  shopName: string;
  invoiceNumber: string;
  date: string;
  customerName: string | null;
  lines: { description: string; quantity: number; rate: number; amount: number; free?: boolean }[];
  beforeTax: number;
  tax: number;
  total: number;
  method: string;
  footer: string | null;
  format: ReceiptFormat;
};

const WIDTH: Record<ReceiptFormat, string> = { A4: '190mm', THERMAL_80: '72mm', THERMAL_58: '48mm' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The receipt as a printable page, sized for the paper (A4, 80 mm or 58 mm rolls). */
export function receiptHtml(r: Receipt): string {
  const small = r.format !== 'A4';
  const rows = r.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.description)}<br><span class="muted">${l.quantity} × ${l.free ? 'free' : money(l.rate)}</span></td><td class="r">${l.free ? '0.00' : money(l.amount)}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.invoiceNumber)}</title><style>
@page { size: ${r.format === 'A4' ? 'A4' : `${WIDTH[r.format]} auto`}; margin: ${small ? '2mm' : '10mm'}; }
body { font-family: ${small ? 'ui-monospace, monospace' : 'system-ui, sans-serif'}; font-size: ${small ? '11px' : '13px'}; width: ${WIDTH[r.format]}; margin: 0 auto; color: #000; }
h1 { font-size: ${small ? '13px' : '18px'}; text-align: center; margin: 0 0 4px; }
.c { text-align: center; } .r { text-align: right; white-space: nowrap; } .muted { color: #444; font-size: 0.9em; }
table { width: 100%; border-collapse: collapse; } td { padding: 2px 0; vertical-align: top; }
.rule { border-top: 1px dashed #000; margin: 6px 0; } .total td { font-weight: bold; font-size: 1.1em; }
</style></head><body>
<h1>${esc(r.shopName)}</h1>
<div class="c">Tax invoice ${esc(r.invoiceNumber)}<br>${esc(r.date)}${r.customerName ? `<br>${esc(r.customerName)}` : ''}</div>
<div class="rule"></div>
<table>${rows}</table>
<div class="rule"></div>
<table>
<tr><td>Before tax</td><td class="r">${money(r.beforeTax)}</td></tr>
<tr><td>GST</td><td class="r">${money(r.tax)}</td></tr>
<tr class="total"><td>Total</td><td class="r">${money(r.total)}</td></tr>
<tr><td>Paid (${esc(r.method)})</td><td class="r">${money(r.total)}</td></tr>
</table>
${r.footer ? `<div class="rule"></div><div class="c">${esc(r.footer)}</div>` : ''}
</body></html>`;
}

/** Opens the receipt and the browser's print dialog. */
export function printReceipt(r: Receipt) {
  const w = window.open('', '_blank', 'width=420,height=640');
  if (!w) return false;
  w.document.write(receiptHtml(r));
  w.document.close();
  w.focus();
  w.print();
  return true;
}
