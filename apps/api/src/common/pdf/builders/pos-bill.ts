import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import { SO_LINE_ORDER } from '../../../modules/sales-orders/line-order';
import { businessDate, DEFAULT_TIME_ZONE } from '../../utils/business-date';
import { isWalkInCustomer } from '../../utils/casual-parties';
import { invoiceOpenBalance } from '../../utils/invoice-balance';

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
  /** The parcel timing the sale was billed for, e.g. "Lunch (12:30 PM – 1:30 PM)"; only on a till that asks for one. */
  timing?: string;
  /** The order's own date, when it is not the bill's. */
  orderDate?: string;
  seller: PosSeller;
  buyer: { name: string | null; phone: string | null; address: string | null; gstin: string | null };
  lines: PosBillLine[];
  taxType: 'CGST+SGST' | 'IGST';
  beforeTax: number;
  tax: number;
  total: number;
  payments: { method: string; amount: number }[];
  /** What the buyer handed over; the total when the till did not say. */
  amountReceived: number;
  change: number;
  footer: string | null;
  /** What is still owed, when the receipt is asked to say so and something is: printed in place of how it was paid. */
  due?: number;
  /**
   * Nothing is owed, but not all of it was money handed over at the till (credit notes settled some or all): what was
   * paid and what was credited, printed in place of the amount received.
   */
  settled?: { paid: number; credited: number };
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

/** A `@db.Date` column: midnight UTC, so it is read in UTC. */
const dayOnly = (date: Date) => date.toLocaleDateString('en-IN', { timeZone: 'UTC' });

/** The bill's own date. The time it was typed in is the time of the sale only when that was on the same day. */
const billDate = (invoiceDate: Date, createdAt: Date) =>
  businessDate(createdAt).getTime() === invoiceDate.getTime() ? createdAt.toLocaleString('en-IN', { timeZone: DEFAULT_TIME_ZONE }) : dayOnly(invoiceDate);

/** The till keeps the timing in the sale's remarks: "POS sale · Lunch (12:30 PM – 1:30 PM)" (apps/web PosPage). */
const billTiming = (remarks: string | null | undefined) => /^POS sale · (.+)$/.exec(remarks?.trim() ?? '')?.[1];

export async function loadPosBill(prisma: PrismaService, invoiceId: string, options: { showDue?: boolean } = {}): Promise<PosBill> {
  const invoice = await prisma.invoiceHeader.findUnique({
    where: { id: invoiceId },
    include: {
      customer: true,
      items: { orderBy: { lineNo: 'asc' } },
      payments: { where: { reversedAt: null }, orderBy: { createdAt: 'asc' } },
      salesOrder: { select: { soNumber: true, orderDate: true, items: { orderBy: SO_LINE_ORDER, include: { product: { select: { description: true, hsnCode: true } } } } } },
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

  const due = options.showDue ? Number(invoiceOpenBalance(invoice)) : 0;
  // A receipt that tells what is owed must not claim money it never got, on a bill that a credit settled.
  const paid = Number(invoice.paidValue);
  const credited = Number(invoice.creditedValue ?? 0);
  const settled = options.showDue && due <= 0 && (credited > 0 || (!invoice.posAmountReceived && paid < Number(invoice.totalValue))) ? { paid, credited } : null;
  const walkIn = isWalkInCustomer(invoice.customer);
  const customer = invoice.customer;
  const orderDate = invoice.salesOrder?.orderDate;
  const timing = billTiming(invoice.remarks);
  return {
    invoiceNumber: invoice.invoiceNumber,
    date: billDate(invoice.invoiceDate, invoice.createdAt),
    orderNumber: invoice.salesOrder?.soNumber ?? null,
    ...(timing ? { timing } : {}),
    ...(orderDate && orderDate.getTime() !== invoice.invoiceDate.getTime() ? { orderDate: dayOnly(orderDate) } : {}),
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
    amountReceived: Number(invoice.posAmountReceived ?? invoice.totalValue),
    change: Math.max(0, Number(invoice.posAmountReceived ?? invoice.totalValue) - Number(invoice.totalValue)),
    footer: profile?.receiptFooter ?? null,
    ...(due > 0 ? { due } : {}),
    ...(settled ? { settled } : {}),
  };
}

export function posBillFilename(invoiceNumber: string): string {
  return `Bill-${invoiceNumber.replace(/[^A-Za-z0-9_-]+/g, '-')}.pdf`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupees = (n: number) => `₹${money(n)}`;
/** A price per unit: up to four decimals when it has them. */
const rate = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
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

/** The till's 80 mm bill, laid out as the till prints it (apps/web/src/lib/pos-receipt.ts, THERMAL_80). */
export function posBillHtml(bill: PosBill): string {
  const { seller, buyer } = bill;
  const sellerBlock = [
    `<div class="label">Sold By :</div>`,
    `<div class="strong">${esc(seller.name)}</div>`,
    seller.tradeName && seller.tradeName !== seller.name ? `<div>${esc(seller.tradeName)}</div>` : '',
    seller.shopName && seller.shopName !== seller.name ? `<div>${esc(seller.shopName)}</div>` : '',
    seller.address ? `<div>${esc(seller.address)}</div>` : '',
    seller.pan ? `<div><span class="strong">PAN No:</span> ${esc(seller.pan)}</div>` : '',
    seller.gstin ? `<div><span class="strong">GST Registration No:</span> ${esc(seller.gstin)}</div>` : '',
  ].join('');
  const buyerBlock = buyer.name
    ? [
        `<div class="label">Billing Address :</div>`,
        `<div class="strong">${esc(buyer.name)}</div>`,
        buyer.address ? `<div>${esc(buyer.address)}</div>` : '',
        buyer.phone ? `<div>Phone: ${esc(buyer.phone)}</div>` : '',
        buyer.gstin ? `<div>GSTIN: ${esc(buyer.gstin)}</div>` : '',
      ].join('')
    : `<div class="label">Billing Address :</div><div>Walk-in customer</div>`;
  const orderBlock = [
    bill.orderNumber ? `<div><span class="strong">Order Number:</span> ${esc(bill.orderNumber)}</div>` : '',
    bill.timing ? `<div><span class="strong">Timing:</span> ${esc(bill.timing)}</div>` : '',
    `<div><span class="strong">Order Date:</span> ${esc(bill.orderDate ?? bill.date)}</div>`,
  ].join('');
  const invoiceBlock = [
    `<div><span class="strong">Invoice Number :</span> ${esc(bill.invoiceNumber)}</div>`,
    `<div><span class="strong">Invoice Date :</span> ${esc(bill.date)}</div>`,
  ].join('');
  const items = bill.lines
    .map((l, i) => {
      const free = l.total === 0 && l.amount === 0;
      const detail = free ? `${l.quantity} × free` : `${l.quantity} × ${rate(l.rate)}${l.discount ? ` − ${money(l.discount)}` : ''} = ${money(l.amount)}`;
      const tax = free ? '' : `<br><span class="muted">${bill.taxType} ${pct(l.taxRate)}: ${money(l.taxAmount)}</span>`;
      return `<tr><td>${i + 1}. ${esc(l.description)}${l.hsn ? `<br><span class="muted">HSN: ${esc(l.hsn)}</span>` : ''}<br><span class="muted">${detail}</span>${tax}</td><td class="r">${money(l.total)}</td></tr>`;
    })
    .join('');
  const method = bill.payments.length ? [...new Set(bill.payments.map((p) => p.method))].join(' + ') : 'Other';
  const paidBy = `<tr><td>Paid by</td><td class="r">${esc(method)}</td></tr>`;
  const paidRows = (
    bill.due
      ? [
          `<tr><td>Paid or credited</td><td class="r">${rupees(bill.total - bill.due)}</td></tr>`,
          `<tr class="strong"><td>Balance to pay</td><td class="r">${rupees(bill.due)}</td></tr>`,
        ]
      : bill.settled
        ? [
            bill.settled.paid > 0 && bill.payments.length ? paidBy : '',
            `<tr><td>Paid</td><td class="r">${rupees(bill.settled.paid)}</td></tr>`,
            bill.settled.credited > 0 ? `<tr><td>Credited</td><td class="r">${rupees(bill.settled.credited)}</td></tr>` : '',
          ]
        : [
            paidBy,
            `<tr><td>Amount received</td><td class="r">${rupees(bill.amountReceived)}</td></tr>`,
            `<tr class="strong"><td>Change returned</td><td class="r">${rupees(bill.change)}</td></tr>`,
          ]
  ).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(bill.invoiceNumber)}</title><style>
html, body { margin: 0; padding: 0; }
body { font-family: ui-monospace, Consolas, "DejaVu Sans Mono", monospace; font-size: 10.5px; width: 80mm; color: #000; }
.bill { padding: 4mm; }
.head { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; }
.brand { font-size: 13px; font-weight: 700; }
.doc { text-align: center; font-weight: 600; }
.cols { display: block; margin-top: 10px; }
.cols > div { margin-top: 6px; }
.label { font-weight: 700; } .strong { font-weight: 700; }
.c { text-align: center; } .r { text-align: right; white-space: nowrap; } .muted { color: #444; font-size: 0.9em; }
table { width: 100%; border-collapse: collapse; } td { padding: 2px 0; vertical-align: top; }
.items td { padding: 3px 0; }
.rule { border-top: 1px dashed #000; margin: 6px 0; } .total td { font-weight: bold; font-size: 1.05em; }
.words { margin-top: 10px; }
.sign { margin-top: 10px; text-align: right; } .sign .space { height: 18px; }
.pay { margin-top: 8px; }
</style></head><body><div class="bill">
<div class="head"><div class="brand">${esc(seller.tradeName || seller.name)}</div><div class="doc">Tax Invoice/Bill of Supply/Cash Memo<br><span class="muted">(Original for Recipient)</span></div></div>
<div class="cols"><div>${sellerBlock}</div><div>${buyerBlock}</div></div>
<div class="cols"><div>${orderBlock}</div><div>${invoiceBlock}</div></div>
<div class="rule"></div>
<table class="items">${items}</table>
<div class="rule"></div>
<table>
<tr><td>Before tax</td><td class="r">${money(bill.beforeTax)}</td></tr>
<tr><td>${bill.taxType}</td><td class="r">${money(bill.tax)}</td></tr>
<tr class="total"><td>TOTAL</td><td class="r">${rupees(bill.total)}</td></tr>
</table>
<div class="words"><span class="strong">Amount in Words:</span><br>${esc(amountInWords(bill.total))}</div>
<div class="rule"></div>
<table class="pay">${paidRows}</table>
<div class="sign"><div class="strong">For ${esc(seller.name)}:</div><div class="space"></div><div>Authorized Signatory</div></div>
${bill.footer ? `<div class="rule"></div><div class="c">${esc(bill.footer)}</div>` : ''}
</div></body></html>`;
}
