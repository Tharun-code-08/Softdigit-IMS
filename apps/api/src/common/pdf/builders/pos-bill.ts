import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import { SO_LINE_ORDER } from '../../../modules/sales-orders/line-order';
import { isWalkInCustomer } from '../../utils/casual-parties';

/**
 * The till's bill, built from the saved sale: the same details as the bill the till prints
 * (apps/web/src/lib/pos-receipt.ts), laid out for an 80 mm roll so it reads well on a phone.
 */
export type PosBillLine = {
  description: string;
  hsn: string | null;
  quantity: number;
  rate: number;
  discount: number;
  amount: number;
  taxRate: number;
  taxAmount: number;
  total: number;
};

export type PosBill = {
  invoiceNumber: string;
  date: string;
  orderNumber: string | null;
  seller: PosSeller;
  buyer: { name: string | null; phone: string | null; address: string | null; gstin: string | null };
  lines: PosBillLine[];
  taxType: 'CGST+SGST' | 'IGST';
  beforeTax: number;
  tax: number;
  total: number;
  payments: { method: string; amount: number }[];
  footer: string | null;
};

export type PosSeller = { name: string; tradeName: string | null; shopName: string | null; address: string; gstin: string | null; pan: string | null };

/**
 * The selling business as a tax invoice shows it: the GST registration the shop sells under (else the company's
 * default one), its legal name and address, falling back to the company and shop. The PAN is characters 3 to 12
 * of the GSTIN.
 */
export async function posSellerDetails(prisma: PrismaService, shopId: string): Promise<PosSeller | null> {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: {
      shopName: true,
      address: true,
      taxId: true,
      companyId: true,
      company: { select: { companyName: true, address: true } },
      gstRegistration: { select: { gstin: true, legalName: true, tradeName: true, address: true, location: true, pincode: true } },
    },
  });
  if (!shop) return null;
  const registration =
    shop.gstRegistration ??
    (shop.companyId
      ? await prisma.gstRegistration.findFirst({
          where: { companyId: shop.companyId, isActive: true },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
          select: { gstin: true, legalName: true, tradeName: true, address: true, location: true, pincode: true },
        })
      : null);
  const gstin = (registration?.gstin ?? shop.taxId ?? '').trim().toUpperCase() || null;
  const pan = gstin && /^\d{2}[A-Z]{5}\d{4}[A-Z]/.test(gstin) ? gstin.slice(2, 12) : null;
  const address = [registration?.address, registration?.location, registration?.pincode].filter((part) => part?.trim()).join(', ');
  return {
    name: registration?.legalName?.trim() || shop.company?.companyName || shop.shopName,
    tradeName: registration?.tradeName?.trim() || null,
    shopName: shop.shopName,
    address: address || shop.address || shop.company?.address || '',
    gstin,
    pan,
  };
}

function methodLabel(method: string | null): string {
  const value = (method ?? '').trim();
  if (!value) return 'Other';
  if (value.toUpperCase() === 'UPI') return 'UPI';
  const words = value.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export async function loadPosBill(prisma: PrismaService, invoiceId: string): Promise<PosBill> {
  const invoice = await prisma.invoiceHeader.findUnique({
    where: { id: invoiceId },
    include: {
      customer: true,
      items: { orderBy: { lineNo: 'asc' } },
      payments: { where: { reversedAt: null }, orderBy: { createdAt: 'asc' } },
      salesOrder: { select: { soNumber: true, items: { orderBy: SO_LINE_ORDER, include: { product: { select: { description: true, hsnCode: true } } } } } },
    },
  });
  if (!invoice) throw new NotFoundException('Invoice not found');
  const seller = await posSellerDetails(prisma, invoice.shopId);
  if (!seller) throw new NotFoundException('Shop not found');

  // The till's own footer: the till of the sale's shift, else the shop's default till.
  const shift = invoice.posShiftId ? await prisma.posShift.findUnique({ where: { id: invoice.posShiftId }, select: { posProfileId: true } }) : null;
  const profile = await prisma.posProfile.findFirst({
    where: shift?.posProfileId ? { id: shift.posProfileId } : { shopId: invoice.shopId, isActive: true, isDefault: true },
    select: { receiptFooter: true },
  });

  // A sale with a service line has its own invoice lines; any other bill's lines are its order's.
  const lines: PosBillLine[] = invoice.items.length
    ? invoice.items.map((item) => ({
        description: item.entryUom ? `${item.description} (${item.entryUom})` : item.description,
        hsn: item.hsnCode,
        quantity: Number(item.entryUom ? item.entryQuantity : item.quantity),
        rate: Number(item.entryUom ? item.entryRate : item.unitPrice),
        discount: Number(item.discountAmount),
        amount: Number(item.taxableValue),
        taxRate: Number(item.gstRate),
        taxAmount: Number(item.cgstAmount) + Number(item.sgstAmount) + Number(item.igstAmount) + Number(item.cessAmount),
        total: Number(item.lineValue),
      }))
    : (invoice.salesOrder?.items ?? []).map((item) => ({
        description: item.entryUom ? `${item.product.description} (${item.entryUom})` : item.product.description,
        hsn: item.product.hsnCode,
        quantity: Number(item.entryUom ? item.entryQuantity : item.quantity),
        rate: Number(item.entryUom ? item.entryRate : item.unitPrice),
        discount: Number(item.discountAmount),
        amount: Number(item.lineValue) - Number(item.taxAmount),
        // The order line's tax rate is a fraction (0.18 for 18%).
        taxRate: Number(item.taxRate) * 100,
        taxAmount: Number(item.taxAmount),
        total: Number(item.lineValue),
      }));

  const walkIn = isWalkInCustomer(invoice.customer);
  const customer = invoice.customer;
  return {
    invoiceNumber: invoice.invoiceNumber,
    date: invoice.createdAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    orderNumber: invoice.salesOrder?.soNumber ?? null,
    seller,
    buyer: walkIn
      ? { name: invoice.walkInName, phone: invoice.walkInPhone, address: null, gstin: null }
      : {
          name: customer.customerName,
          phone: customer.phone,
          address: [customer.street, customer.city, customer.state, customer.postalCode].filter((part) => part?.trim()).join(', ') || null,
          gstin: customer.taxId,
        },
    lines,
    taxType: Number(invoice.totalIgst) > 0 ? 'IGST' : 'CGST+SGST',
    beforeTax: Number(invoice.totalValue) - Number(invoice.taxAmount),
    tax: Number(invoice.taxAmount),
    total: Number(invoice.totalValue),
    payments: invoice.payments.map((p) => ({ method: methodLabel(p.method), amount: Number(p.amount) })),
    footer: profile?.receiptFooter ?? null,
  };
}

export function posBillFilename(invoiceNumber: string): string {
  return `Bill-${invoiceNumber.replace(/[^A-Za-z0-9_-]+/g, '-')}.pdf`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
function amountInWords(amount: number): string {
  const paiseTotal = Math.round(Math.abs(amount) * 100);
  const whole = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  return `${wholeInWords(whole)}${paise ? ` and ${belowHundred(paise)} Paise` : ''} only`;
}

export function posBillHtml(bill: PosBill): string {
  const { seller, buyer } = bill;
  const row = (label: string, value: string) => `<div><span class="strong">${label}</span> ${esc(value)}</div>`;
  const sellerBlock = [
    `<div class="strong">Sold By :</div><div class="strong">${esc(seller.name)}</div>`,
    seller.tradeName && seller.tradeName !== seller.name ? `<div>${esc(seller.tradeName)}</div>` : '',
    seller.shopName && seller.shopName !== seller.name ? `<div>${esc(seller.shopName)}</div>` : '',
    seller.address ? `<div>${esc(seller.address)}</div>` : '',
    seller.pan ? row('PAN No:', seller.pan) : '',
    seller.gstin ? row('GST Registration No:', seller.gstin) : '',
  ].join('');
  const buyerBlock = [
    `<div class="strong">Billing Address :</div><div class="strong">${esc(buyer.name || 'Walk-in customer')}</div>`,
    buyer.address ? `<div>${esc(buyer.address)}</div>` : '',
    buyer.phone ? `<div>Phone: ${esc(buyer.phone)}</div>` : '',
    buyer.gstin ? `<div>GSTIN: ${esc(buyer.gstin)}</div>` : '',
  ].join('');
  const items = bill.lines
    .map((l, i) => {
      const free = l.total === 0;
      const detail = free ? `${l.quantity} × free` : `${l.quantity} × ${money(l.rate)}${l.discount ? ` − ${money(l.discount)}` : ''} = ${money(l.amount)}`;
      const tax = free ? '' : `<br><span class="muted">${bill.taxType} ${pct(l.taxRate)}: ${money(l.taxAmount)}</span>`;
      return `<tr><td>${i + 1}. ${esc(l.description)}${l.hsn ? `<br><span class="muted">HSN: ${esc(l.hsn)}</span>` : ''}<br><span class="muted">${detail}</span>${tax}</td><td class="r">${money(l.total)}</td></tr>`;
    })
    .join('');
  const paid = bill.payments.map((p) => `<tr><td>Paid by ${esc(p.method)}</td><td class="r">${rupees(p.amount)}</td></tr>`).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(bill.invoiceNumber)}</title><style>
html, body { margin: 0; padding: 0; }
body { font-family: ui-monospace, Consolas, "DejaVu Sans Mono", monospace; font-size: 10.5px; color: #000; width: 80mm; }
.bill { padding: 4mm; }
.center { text-align: center; } .brand { font-size: 13px; font-weight: 700; } .strong { font-weight: 700; }
.block { margin-top: 6px; } .r { text-align: right; white-space: nowrap; } .muted { color: #444; font-size: 0.9em; }
table { width: 100%; border-collapse: collapse; } td { padding: 3px 0; vertical-align: top; }
.rule { border-top: 1px dashed #000; margin: 6px 0; } .total td { font-weight: 700; font-size: 1.05em; }
</style></head><body><div class="bill">
<div class="center"><div class="brand">${esc(seller.tradeName || seller.name)}</div><div class="strong">Tax Invoice/Bill of Supply/Cash Memo</div></div>
<div class="block">${sellerBlock}</div>
<div class="block">${buyerBlock}</div>
<div class="block">${bill.orderNumber ? row('Order Number:', bill.orderNumber) : ''}${row('Invoice Number :', bill.invoiceNumber)}${row('Invoice Date :', bill.date)}</div>
<div class="rule"></div>
<table>${items}</table>
<div class="rule"></div>
<table>
<tr><td>Before tax</td><td class="r">${money(bill.beforeTax)}</td></tr>
<tr><td>${bill.taxType}</td><td class="r">${money(bill.tax)}</td></tr>
<tr class="total"><td>TOTAL</td><td class="r">${rupees(bill.total)}</td></tr>
</table>
<div class="block"><span class="strong">Amount in Words:</span><br>${esc(amountInWords(bill.total))}</div>
${paid ? `<div class="rule"></div><table>${paid}</table>` : ''}
${bill.footer ? `<div class="rule"></div><div class="center">${esc(bill.footer)}</div>` : ''}
</div></body></html>`;
}
