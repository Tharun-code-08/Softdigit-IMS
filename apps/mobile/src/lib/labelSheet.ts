/** The labels that are printed: what stands on each, how many there are of it, and the sheet of paper. Pure rules, tested in labelSheet.test.ts. */
import type { BarcodeFormat } from '@/lib/barcodeGenerator';
import { isMeasured } from '@/lib/line-units';
import type { Product } from '@/lib/product-record';

/** A4 is 210mm × 297mm. Each size maps to a label grid that tiles it. */
export const LABEL_SIZES = {
  small: { label: 'Small (50×25mm, 40/page)', w: 50, h: 25, cols: 4, rows: 10, font: 8 },
  medium: { label: 'Medium (65×35mm, 24/page)', w: 65, h: 35, cols: 3, rows: 8, font: 10 },
  large: { label: 'Large (100×60mm, 8/page)', w: 100, h: 60, cols: 2, rows: 4, font: 12 },
} as const;

export type LabelSizeKey = keyof typeof LABEL_SIZES;

/**
 * The height the rows and the margins round them add up to. Android's A4 is a little under 297 mm, and a sheet that
 * fills 297 exactly can lose its last row of labels to a second page.
 */
const SHEET_HEIGHT_MM = 296;

/** What is printed for a scanner to read. Both carry the same code. */
export type LabelCode = 'barcode' | 'qr';

export type LabelOptions = {
  size: LabelSizeKey;
  code: LabelCode;
  showName: boolean;
  showBarcode: boolean;
  showPrice: boolean;
  /** On products that have one. */
  showMrp: boolean;
  showSku: boolean;
};

/** One of the packs of a product, such as a box of 12. */
export type LabelPack = { uomId: string; code: string; factor: number };
/** Labels of one kind for one product. A product can have some for a piece, and others for a box. */
export type QueueEntry = {
  product: Product;
  /** How many, as it is typed. */
  count: string;
  /** Null: for one piece. */
  pack: LabelPack | null;
  /** The code on the label. Null: the code of the product, and on a pack, which has to be told from a piece, none yet. */
  barcode: string | null;
};

/** What stands on a label. */
export type Label = {
  /** With its pack: "Blue pen · BOX of 12". */
  name: string;
  /** For the scanner. Null: a pack without a barcode of its own. */
  code: string | null;
  symbol: Exclude<BarcodeFormat, 'qrcode'>;
  /** To be read by people. */
  sku: string;
  price: number;
  mrp: number | null;
};

const hasRightCheckDigit = (digits: string): boolean => {
  const sum = [...digits.slice(0, -1)].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === Number(digits.slice(-1));
};
const BY_LENGTH: Readonly<Record<number, Label['symbol'] | undefined>> = { 8: 'ean8', 12: 'upca', 13: 'ean13' };
/** An EAN-13 that begins with 0 has the bars of a UPC-A, and many scanners read it without that 0: no product has the code then. */
const losesItsZero = (digits: string): boolean => digits.length === 13 && digits.startsWith('0');
/** How the barcode of a product is drawn: as on its pack where it is a number of the shops, and else in the bars that take any text and give it back as it is. */
export const symbolOf = (code: string): Label['symbol'] => (/^\d+$/.test(code) && hasRightCheckDigit(code) && !losesItsZero(code) ? BY_LENGTH[code.length] : undefined) ?? 'code128';

const paise = (amount: number): number => Math.round(amount * 100) / 100;
/** As on the website: a pack costs as much as what is in it. The code of the product itself is always drawn in the bars that it always had. */
export function labelOf({ product, pack, barcode }: Pick<QueueEntry, 'product' | 'pack' | 'barcode'>): Label {
  const { description, productCode, sellingPrice, mrp = null } = product;
  if (pack) {
    return {
      name: `${description} · ${packName(pack)}`, code: barcode, symbol: barcode === null ? 'code128' : symbolOf(barcode), sku: barcode ?? productCode, price: paise(sellingPrice * pack.factor), mrp: mrp === null ? null : paise(mrp * pack.factor),
    };
  }
  return { name: description, code: barcode ?? productCode, symbol: barcode === null ? 'code128' : symbolOf(barcode), sku: productCode, price: sellingPrice, mrp };
}
/** "BOX of 12" */
export const packName = ({ code, factor }: LabelPack): string => `${code} of ${factor}`;

/** For the picture of a code: it hangs on nothing else. */
export const pictureKey = (kind: LabelCode, { code, symbol }: Label): string => `${kind === 'qr' ? 'qrcode' : symbol}:${code ?? ''}`;

// What is in the queue

export const MOST_LABELS = 999;
/** 0 while there is no number that can be printed. */
export const labelCount = (typed: string): number => (/^\d{1,3}$/.test(typed.trim()) ? Number(typed) : 0);
/** One for each piece that came. What is weighed or poured comes in no pieces, so there is one for all of it. */
export const labelsFor = (quantity: number, uom: string): number => (isMeasured(uom) ? 1 : Math.min(MOST_LABELS, Math.max(1, Math.ceil(quantity))));

/** What tells the entries of the queue apart. */
export const entryKey = ({ product, pack }: Pick<QueueEntry, 'product' | 'pack'>): string => `${product.id}:${pack?.uomId ?? ''}`;
const together = (one: string, other: number): string => String(Math.min(MOST_LABELS, labelCount(one) + other));

/** Labels for the pieces of a product, or more of them where there are some already. */
export function withLabels(queue: readonly QueueEntry[], product: Product, count: number): QueueEntry[] {
  const key = entryKey({ product, pack: null });
  if (!queue.some((entry) => entryKey(entry) === key)) return [...queue, { product, count: String(Math.min(MOST_LABELS, count)), pack: null, barcode: null }];
  return queue.map((entry) => (entryKey(entry) === key ? { ...entry, count: together(entry.count, count) } : entry));
}
/** The labels of an entry are for something else now. Where that stands in the queue already, both become one. */
export function withChoice(queue: readonly QueueEntry[], key: string, choice: Pick<QueueEntry, 'pack' | 'barcode'>): QueueEntry[] {
  const now = queue.find((entry) => entryKey(entry) === key);
  if (!now) return [...queue];
  const next = { ...now, ...choice };
  const nextKey = entryKey(next);
  const same = nextKey === key ? undefined : queue.find((entry) => entryKey(entry) === nextKey);
  return queue.filter((entry) => entry !== same).map((entry) => (entry === now ? { ...next, count: same ? together(next.count, labelCount(same.count)) : next.count } : entry));
}

/** What the labels of these goods are for, with what came twice taken together. */
export function labelsOfGoods(items: readonly { productId: string; quantity: number | string; uom: string }[], products: ReadonlyMap<string, Product>): { queue: QueueEntry[]; missing: number } {
  const goods = new Map<string, { quantity: number; uom: string }>();
  for (const { productId, quantity, uom } of items) goods.set(productId, { quantity: (goods.get(productId)?.quantity ?? 0) + Number(quantity), uom });
  let queue: QueueEntry[] = [];
  let missing = 0;
  for (const [productId, { quantity, uom }] of goods) {
    const product = products.get(productId);
    if (product) queue = withLabels(queue, product, labelsFor(quantity, uom));
    else missing += 1;
  }
  return { queue, missing };
}

/** The side of a printed QR code in millimetres: as large as the label allows while the words keep half of it. */
export function qrSide(size: LabelSizeKey) {
  const s = LABEL_SIZES[size];
  return Math.min(s.h - 3, Math.round(s.w * 0.48));
}

/** "MRP ₹25.00 (incl. of all taxes)", in the words of the website, or null where there is none. */
export const mrpText = ({ mrp }: Pick<Label, 'mrp'>, formatPrice: (value: number) => string): string | null => (mrp === null ? null : `MRP ${formatPrice(mrp)} (incl. of all taxes)`);

export function totalLabels(queue: readonly QueueEntry[]) {
  return queue.reduce((sum, { count }) => sum + labelCount(count), 0);
}

export function labelsPerPage(size: LabelSizeKey) {
  const s = LABEL_SIZES[size];
  return s.cols * s.rows;
}

export function pageCount(queue: readonly QueueEntry[], size: LabelSizeKey) {
  return Math.max(1, Math.ceil(totalLabels(queue) / labelsPerPage(size)));
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function labelCell(
  label: Label,
  barcodeDataUrl: string | undefined,
  opts: LabelOptions,
  formatPrice: (value: number) => string,
) {
  const s = LABEL_SIZES[opts.size];
  const qr = opts.code === 'qr' && opts.showBarcode && !!barcodeDataUrl;
  const parts: string[] = [];
  if (opts.showName) {
    parts.push(
      `<div style="font-size:${s.font}px;font-weight:600;line-height:1.15;overflow:hidden;max-height:${s.font * 2.4}px;">${escapeHtml(label.name)}</div>`,
    );
  }
  if (!qr && opts.showBarcode && barcodeDataUrl) {
    parts.push(
      `<img src="${barcodeDataUrl}" style="width:92%;max-height:${Math.round(s.h * 0.45)}mm;object-fit:contain;"/>`,
    );
  }
  // The barcode image already renders the code as human-readable text, so the
  // SKU line is only added when the barcode itself is hidden, or is a QR code.
  if (qr || (opts.showSku && !opts.showBarcode)) {
    parts.push(`<div style="font-size:${s.font - 1}px;">${escapeHtml(qr ? (label.code ?? label.sku) : label.sku)}</div>`);
  }
  if (opts.showPrice) {
    parts.push(
      `<div style="font-size:${s.font + 1}px;font-weight:700;">${escapeHtml(formatPrice(label.price))}</div>`,
    );
  }
  const mrp = opts.showMrp ? mrpText(label, formatPrice) : null;
  if (mrp) parts.push(`<div style="font-size:${s.font - 1.5}px;">${escapeHtml(mrp)}</div>`);
  if (!qr) return `<div class="label">${parts.join('')}</div>`;
  const side = qrSide(opts.size);
  return `<div class="label qr"><img src="${barcodeDataUrl}" style="width:${side}mm;height:${side}mm;"/><div class="words">${parts.join('')}</div></div>`;
}

/**
 * Build a printable A4 sheet: the queue is flattened (each entry repeated
 * as often as it is wanted) into a fixed grid; the browser engine paginates
 * automatically because every label has exact mm dimensions. `pictures`: of the codes, by `pictureKey`.
 */
export function buildSheetHtml(
  queue: readonly QueueEntry[],
  pictures: Readonly<Record<string, string>>,
  opts: LabelOptions,
  formatPrice: (value: number) => string,
) {
  const s = LABEL_SIZES[opts.size];
  const cells: string[] = [];
  for (const entry of queue) {
    const label = labelOf(entry);
    const cell = labelCell(label, pictures[pictureKey(opts.code, label)], opts, formatPrice);
    for (let i = labelCount(entry.count); i > 0; i--) cells.push(cell);
  }

  return `<!doctype html><html><head><meta charset="utf-8"/>
<style>
  @page { size: A4; margin: ${(SHEET_HEIGHT_MM - s.h * s.rows) / 2}mm ${(210 - s.w * s.cols) / 2}mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, Roboto, Helvetica, Arial, sans-serif; }
  .sheet { display: flex; flex-wrap: wrap; width: ${s.w * s.cols}mm; }
  .label {
    width: ${s.w}mm;
    height: ${s.h}mm;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 1mm;
    border: 0.2mm dashed #bbb; /* cutting guide */
    page-break-inside: avoid;
  }
  .label.qr { flex-direction: row; gap: 1mm; }
  .words { flex: 1; min-width: 0; text-align: left; overflow-wrap: anywhere; }
</style></head>
<body><div class="sheet">${cells.join('')}</div></body></html>`;
}
