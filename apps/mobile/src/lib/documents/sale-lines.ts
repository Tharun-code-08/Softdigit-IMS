import type { FieldErrors } from '@/lib/errors';

/**
 * Lines of a sale document (an invoice or a credit note) as typed on the phone, and the request the server takes.
 * The phone never works out amounts: prices left empty take the server's suggested price, GST comes from the
 * product's HSN code or the product itself, and every total shown is the server's preview (mobile 2.4).
 */
export type SaleLineDraft = {
  /** Stable key for the list (a product line uses its product id). */
  key: string;
  productId?: string;
  /** What the person sees: product code and name, or the free text of a line without a product. */
  label: string;
  uom?: string;
  quantity: string;
  /** Empty on a product line: the server's price. Required without a product. */
  unitPrice: string;
  /** Discount on the line, in money; empty means none. */
  discount: string;
  /** GST % for a line without a product (one of GST_RATES). On a product line: empty for the server's rate, or the
   *  rate of the invoice line it was copied from (a credit note credits at the invoice's rate). */
  gstRate: string;
  /** Copied from an invoice line: shown as such. */
  fromInvoice?: boolean;
  /** The product's usual selling price, sent when no price is typed on a document that needs one (an order). */
  defaultPrice?: string;
  /** What a pricing rule gives away: it has no price. */
  isFree?: boolean;
  /** A saved line that was entered in another unit than the one the product is kept in, such as 2 BOX at 600. */
  isOtherUnit?: boolean;
  /** The GST of a saved line, which goes back as it was. Without it the server takes that of the product. */
  taxes?: LineTaxes;
  /** How many decimals the saved quantity has, where that is more than can be typed elsewhere. */
  decimals?: number;
};

/** As percentages, and the cess of one unit in money. */
export type LineTaxes = { cgstRate: number; sgstRate: number; igstRate: number; cessRate: number; cessPerUnit: number };

export type SaleItem = {
  productId?: string;
  description?: string;
  quantity: number;
  uom?: string;
  unitPrice?: number;
  discountAmount?: number;
  gstRate?: number;
};

/** What SaleLinesEditor can mark in a line, in the server's words (`lines` of hooks/use-create-form). */
export const SALE_LINE_MARKS = ['productId', 'description', 'quantity', 'unitPrice', 'discountAmount', 'gstRate', 'taxRate'] as const;

/** The GST rates offered for a line without a product. */
export const GST_RATES = ['0', '5', '12', '18', '28'] as const;

const decimal = (value: string): number | null => {
  const text = value.trim().replace(/,/g, '');
  if (!text) return null;
  if (!/^\d+(\.\d+)?$/.test(text)) return Number.NaN;
  return Number(text);
};

const USUAL_DECIMALS = 3;
/** By a hair, as 2.01 times 1000 is not quite 2010 for a computer. */
function hasTooManyDecimals(quantity: number, { decimals = USUAL_DECIMALS }: SaleLineDraft): boolean {
  const moved = quantity * 10 ** decimals;
  return Math.abs(moved - Math.round(moved)) > 1e-6;
}

/** The items to send, or the first problem to fix (in plain words, naming the line). */
export function saleItems(lines: SaleLineDraft[]): { items: SaleItem[]; problem: null } | { items: null; problem: string } {
  if (lines.length === 0) return { items: null, problem: 'Add at least one line.' };
  const items: SaleItem[] = [];
  for (const [index, line] of lines.entries()) {
    const at = `Line ${index + 1} (${line.label || 'no description'})`;
    const quantity = decimal(line.quantity);
    if (quantity === null || !Number.isFinite(quantity) || quantity <= 0) return { items: null, problem: `${at}: enter a quantity greater than 0.` };
    if (hasTooManyDecimals(quantity, line)) return { items: null, problem: `${at}: use at most ${line.decimals ?? USUAL_DECIMALS} decimals in the quantity.` };
    const price = decimal(line.unitPrice);
    if (price !== null && !Number.isFinite(price)) return { items: null, problem: `${at}: enter the price as a number.` };
    const discount = decimal(line.discount);
    if (discount !== null && !Number.isFinite(discount)) return { items: null, problem: `${at}: enter the discount as a number.` };
    const item: SaleItem = { quantity };
    if (line.productId) {
      item.productId = line.productId;
      if (line.uom) item.uom = line.uom;
      const rate = decimal(line.gstRate);
      if (rate !== null && Number.isFinite(rate)) item.gstRate = rate;
    } else {
      const description = line.label.trim();
      if (!description) return { items: null, problem: `Line ${index + 1}: describe what it is for.` };
      if (price === null) return { items: null, problem: `${at}: enter the price.` };
      const rate = decimal(line.gstRate);
      if (rate === null || !Number.isFinite(rate)) return { items: null, problem: `${at}: choose the GST rate.` };
      item.description = description;
      item.gstRate = rate;
    }
    if (price !== null) item.unitPrice = price;
    if (discount !== null && discount > 0) item.discountAmount = discount;
    items.push(item);
  }
  return { items, problem: null };
}

/**
 * What is wrong in the lines, all of it at once, for their marks: { 'lines.1.quantity': '…' }. The same rules as `saleItems`.
 * `needsPrice`: a product line needs a price too, typed or the usual one (an order).
 */
export function lineProblems(lines: readonly SaleLineDraft[], { needsPrice = false }: { needsPrice?: boolean } = {}): FieldErrors {
  return Object.fromEntries(lines.flatMap((line, index) => {
    const quantity = decimal(line.quantity);
    const price = decimal(line.unitPrice);
    const discount = decimal(line.discount);
    const rate = decimal(line.gstRate);
    const isFree = !line.productId;
    const found: [string, string | false][] = [
      ['description', isFree && !line.label.trim() && 'Say what it is for'],
      ['quantity', quantity === null || !Number.isFinite(quantity) || quantity <= 0 ? 'Enter a quantity greater than 0' : hasTooManyDecimals(quantity, line) && `Use at most ${line.decimals ?? USUAL_DECIMALS} decimals`],
      ['unitPrice', price === null ? (isFree || (needsPrice && line.defaultPrice === undefined)) && 'Enter the price' : !Number.isFinite(price) && 'Enter the price as a number'],
      ['discountAmount', discount !== null && !Number.isFinite(discount) && 'Enter the discount as a number'],
      ['gstRate', isFree && (rate === null || !Number.isFinite(rate)) && 'Choose the GST rate'],
    ];
    return found.flatMap(([field, said]) => (said ? [[`lines.${index}.${field}`, said]] : []));
  }));
}

/**
 * Adds a product, or one more of it when it is already on the document. A line that is given away, or that counts in another unit,
 * is not one more of it.
 */
export function addProductLine(
  lines: SaleLineDraft[],
  product: { id: string; productCode: string; description: string; uom: string; sellingPrice?: number | null; purchasePrice?: number | null },
  /** Which price fills an empty line: the selling price (sales), or the purchase price (a purchase order). */
  priceKind: 'selling' | 'purchase' = 'selling',
): SaleLineDraft[] {
  const usual = priceKind === 'purchase' ? product.purchasePrice : product.sellingPrice;
  const existing = lines.find((l) => l.productId === product.id && !l.isFree && !l.isOtherUnit);
  if (existing) {
    return lines.map((l) => {
      if (l !== existing) return l;
      const quantity = decimal(l.quantity);
      return { ...l, quantity: String(quantity !== null && Number.isFinite(quantity) ? quantity + 1 : 1) };
    });
  }
  return [
    ...lines,
    {
      key: product.id,
      productId: product.id,
      label: `${product.productCode} — ${product.description}`,
      uom: product.uom,
      quantity: '1',
      unitPrice: '',
      discount: '',
      gstRate: '',
      ...(usual != null ? { defaultPrice: String(usual) } : {}),
    },
  ];
}

/** A line without a product (a service, a charge). */
export function freeLine(key: string): SaleLineDraft {
  return { key, label: '', quantity: '1', unitPrice: '', discount: '', gstRate: '18' };
}

type InvoiceLine = { lineNo: number; productId?: string | null; description?: string | null; quantity: string | number; uom?: string | null; unitPrice: string | number; gstRate: string | number };

/** An invoice's line as a credit note line: its product, quantity, price and GST rate, to change or remove. */
export function lineFromInvoice(line: InvoiceLine): SaleLineDraft {
  return {
    key: `inv-${line.lineNo}`,
    productId: line.productId ?? undefined,
    label: line.description ?? '',
    uom: line.productId ? (line.uom ?? undefined) : undefined,
    quantity: String(Number(line.quantity)),
    unitPrice: String(Number(line.unitPrice)),
    discount: '',
    gstRate: String(Number(line.gstRate)),
    fromInvoice: true,
  };
}

/** A line of an order as it is sent. */
export type OrderItem = { productId: string; quantity: number; unitPrice: number; uom?: string; discountAmount?: number; isFree?: boolean } & Partial<LineTaxes>;

/**
 * Lines of a sales order or quotation: products only, each with a price (typed, else the product's usual price; the
 * server's pricing rules may still set it). GST is left to the server, but for a line that was saved with its own.
 */
export function orderItems(lines: SaleLineDraft[]): { items: OrderItem[]; problem: null } | { items: null; problem: string } {
  const checked = saleItems(lines);
  if (!checked.items) return checked;
  const items: OrderItem[] = [];
  for (const [index, item] of checked.items.entries()) {
    const line = lines[index];
    if (!item.productId) return { items: null, problem: `Line ${index + 1}: pick a product.` };
    const price = line.isFree ? 0 : (item.unitPrice ?? (line.defaultPrice !== undefined ? Number(line.defaultPrice) : null));
    if (price === null || !Number.isFinite(price)) return { items: null, problem: `${line.label}: enter the price.` };
    items.push({
      productId: item.productId, quantity: item.quantity, unitPrice: price, ...(item.uom ? { uom: item.uom } : {}), ...(item.discountAmount ? { discountAmount: item.discountAmount } : {}),
      ...(line.isFree ? { isFree: true } : {}), ...line.taxes,
    });
  }
  return { items, problem: null };
}

/**
 * Lines of a purchase order (mobile 3.3, T1): products with a quantity and rate (typed, else the product's purchase
 * price), as the server takes them; and the sum of quantity × rate to show before saving (a purchase order carries no
 * GST; the saved order shows the server's total).
 */
export function purchaseItems(lines: SaleLineDraft[]): { items: { productId: string; orderQty: number; rate: number; uom?: string }[]; estimate: number; problem: null } | { items: null; estimate: null; problem: string } {
  const checked = orderItems(lines);
  if (!checked.items) return { items: null, estimate: null, problem: checked.problem };
  const items = checked.items.map((i) => ({ productId: i.productId, orderQty: i.quantity, rate: i.unitPrice, ...(i.uom ? { uom: i.uom } : {}) }));
  const estimate = Math.round(items.reduce((sum, i) => sum + i.orderQty * i.rate, 0) * 100) / 100;
  return { items, estimate, problem: null };
}
