import { Prisma } from '@prisma/client';

export type ChequePoint = { x: number; y: number };
/** Where each field goes, in millimetres from the cheque leaf's top-left corner. */
export type ChequeLayout = {
  date: ChequePoint & { spacing: number };
  payee: ChequePoint & { width: number };
  amountWords: ChequePoint & { width: number; lineHeight: number };
  amountFigures: ChequePoint;
  accountNumber: ChequePoint;
  signatory: ChequePoint;
  acPayee: ChequePoint;
};

/**
 * A CTS-2010 cheque leaf (202 × 92 mm) as most Indian banks print them: date boxes top right, the payee line, two lines
 * for the amount in words, the amount box on the right, the signature bottom right. Banks differ by a few millimetres;
 * a test print shows what to move.
 */
export const CTS_2010_LAYOUT: ChequeLayout = {
  date: { x: 152, y: 8, spacing: 5.1 },
  payee: { x: 18, y: 19.5, width: 150 },
  amountWords: { x: 30, y: 27.5, width: 132, lineHeight: 7.5 },
  amountFigures: { x: 160, y: 36 },
  accountNumber: { x: 22, y: 48 },
  signatory: { x: 140, y: 62 },
  acPayee: { x: 8, y: 7 },
};

export type ChequeTemplateView = {
  paper: 'CHEQUE' | 'A4';
  widthMm: number;
  heightMm: number;
  offsetXMm: number;
  offsetYMm: number;
  fontSizePt: number;
  dateStyle: 'BOXES' | 'TEXT';
  acPayee: boolean;
  printAccountNumber: boolean;
  signatoryText: string | null;
  layout: ChequeLayout;
};

export type ChequeData = { payee: string; amount: string; date: string; accountNumber?: string | null };

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below100 = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const below1000 = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', n % 100 ? below100(n % 100) : ''].filter(Boolean).join(' ');

/** A whole number in words, Indian style: crore, lakh, thousand, hundred ("One Lakh Twenty Three Thousand"). */
export function indianNumberInWords(n: number): string {
  if (!Number.isInteger(n) || n < 0) throw new Error('A whole number of zero or more');
  if (n === 0) return 'Zero';
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor((n % 1e7) / 1e5);
  const thousand = Math.floor((n % 1e5) / 1e3);
  const rest = n % 1e3;
  return [crore ? `${indianNumberInWords(crore)} Crore` : '', lakh ? `${below100(lakh)} Lakh` : '', thousand ? `${below100(thousand)} Thousand` : '', rest ? below1000(rest) : '']
    .filter(Boolean)
    .join(' ');
}

/** An amount as a cheque writes it: "Rupees Twelve Thousand Five Hundred and Fifty Paise Only". */
export function rupeesInWords(amount: Prisma.Decimal.Value): string {
  const [rupees, paise] = new Prisma.Decimal(amount).toFixed(2).split('.').map(Number);
  return `Rupees ${indianNumberInWords(rupees)}${paise ? ` and ${below100(paise)} Paise` : ''} Only`;
}

/** An amount in figures with Indian grouping, guarded against additions: "**1,23,456.78/-". */
export function chequeFigures(amount: Prisma.Decimal.Value): string {
  const [rupees, paise] = new Prisma.Decimal(amount).toFixed(2).split('.');
  const last3 = rupees.slice(-3);
  const rest = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `**${rest ? `${rest},${last3}` : last3}.${paise}/-`;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const mm = (n: number) => `${Math.round(n * 10) / 10}mm`;

/**
 * The cheque as an HTML page for the PDF renderer: each field absolutely placed in millimetres; the page the size of
 * the leaf, or A4 with the leaf at its top-left corner. The date is a YYYY-MM-DD calendar date.
 */
export function renderChequeHtml(t: ChequeTemplateView, d: ChequeData): string {
  const L = t.layout;
  const [y, m, day] = d.date.slice(0, 10).split('-');
  const digits = `${day}${m}${y}`;
  const date =
    t.dateStyle === 'BOXES'
      ? digits
          .split('')
          .map((c, i) => `<div class="f" style="left:${mm(L.date.x + i * L.date.spacing)};top:${mm(L.date.y)}">${c}</div>`)
          .join('')
      : `<div class="f" style="left:${mm(L.date.x)};top:${mm(L.date.y)}">${day}/${m}/${y}</div>`;
  const page = t.paper === 'A4' ? { w: 210, h: 297 } : { w: t.widthMm, h: t.heightMm };
  const parts = [
    date,
    `<div class="f payee" style="left:${mm(L.payee.x)};top:${mm(L.payee.y)};width:${mm(L.payee.width)}">${escape(d.payee)}</div>`,
    `<div class="f words" style="left:${mm(L.amountWords.x)};top:${mm(L.amountWords.y)};width:${mm(L.amountWords.width)};line-height:${mm(L.amountWords.lineHeight)}">${escape(rupeesInWords(d.amount))}</div>`,
    `<div class="f figures" style="left:${mm(L.amountFigures.x)};top:${mm(L.amountFigures.y)}">${escape(chequeFigures(d.amount))}</div>`,
    t.acPayee ? `<div class="f acpayee" style="left:${mm(L.acPayee.x)};top:${mm(L.acPayee.y)}">A/C PAYEE</div>` : '',
    t.printAccountNumber && d.accountNumber ? `<div class="f" style="left:${mm(L.accountNumber.x)};top:${mm(L.accountNumber.y)}">A/c No. ${escape(d.accountNumber)}</div>` : '',
    t.signatoryText ? `<div class="f signatory" style="left:${mm(L.signatory.x)};top:${mm(L.signatory.y)}">${escape(t.signatoryText)}</div>` : '',
  ].filter(Boolean);
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Cheque</title><style>
@page { size: ${mm(page.w)} ${mm(page.h)}; margin: 0; }
html, body { margin: 0; padding: 0; }
body { width: ${mm(page.w)}; height: ${mm(page.h)}; position: relative; font-family: Arial, Helvetica, sans-serif; font-size: ${t.fontSizePt}pt; color: #000; }
.leaf { position: absolute; left: ${mm(t.offsetXMm)}; top: ${mm(t.offsetYMm)}; width: ${mm(t.widthMm)}; height: ${mm(t.heightMm)}; }
.f { position: absolute; white-space: nowrap; }
.payee { overflow: hidden; }
.words { white-space: normal; }
.figures { font-weight: bold; }
.acpayee { padding: 1mm 3mm; border-top: 0.3mm solid #000; border-bottom: 0.3mm solid #000; transform: rotate(-20deg); transform-origin: left top; font-size: 0.8em; font-weight: bold; letter-spacing: 0.3mm; }
.signatory { font-size: 0.85em; }
</style></head>
<body><div class="leaf">
${parts.join('\n')}
</div></body></html>`;
}
