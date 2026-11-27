/** A line being entered on the invoice form (strings, as typed). */
export type InvoiceLineDraft = {
  key: number;
  productId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  /** Typed only to override; blank leaves it to the server (the HSN code's rate, else the product's). */
  gstRate: string;
  /** The picked product's own GST %, used for the estimate while gstRate is blank. */
  productGstRate: string;
  /** A service over a period (accounting 6.4a): its first and last day ('' for neither). */
  serviceStart?: string;
  serviceEnd?: string;
  /** B2.1c-2: the rate was changed by hand, so a suggested price no longer fills it. */
  priceManual?: boolean;
  /** B2.1c-2: a free line a pricing rule gives (rate 0). */
  isFree?: boolean;
  /** B3.1c-2: the unit the quantity and price are in (one of the product's units); empty is its stock unit. */
  uom?: string;
  /** Stock units in that unit (12 for a box of 12). */
  uomFactor?: number;
};

/** What the API takes for a line (`POST /invoices` `items`). */
export type InvoiceLinePayload = {
  productId?: string;
  description?: string;
  quantity: number;
  unitPrice?: number;
  discountAmount?: number;
  gstRate?: number;
  /** Both or neither: the revenue is deferred and recognized month by month over the period. */
  serviceStartDate?: string;
  serviceEndDate?: string;
  isFree?: boolean;
  uom?: string;
};

let nextKey = 1;
export const emptyInvoiceLine = (): InvoiceLineDraft => ({ key: nextKey++, productId: '', description: '', quantity: '1', unitPrice: '', discountAmount: '', gstRate: '', productGstRate: '', serviceStart: '', serviceEnd: '' });

const paise = (n: number) => Math.round(n * 100);

/**
 * A preview of a line's amounts in paise, the way the server works them out
 * (GST on the price less discount, rounded once), at the rate typed or else the
 * product's own. The server's figures are final: it may take the rate and cess
 * from the HSN code (GST setup), and decides IGST versus CGST + SGST from the GSTINs.
 */
export function estimateLine(
  line: Pick<InvoiceLineDraft, 'quantity' | 'unitPrice' | 'discountAmount' | 'gstRate'> & { productGstRate?: string },
  /** MRP pricing: the price includes GST; the total is price × quantity and the tax is worked back out of it. */
  pricesIncludeTax = false,
) {
  const quantity = Number(line.quantity) || 0;
  const gross = Math.max(paise(quantity * (Number(line.unitPrice) || 0)) - paise(Number(line.discountAmount) || 0), 0);
  const rate = Number(line.gstRate.trim() !== '' ? line.gstRate : (line.productGstRate ?? '')) || 0;
  if (pricesIncludeTax) {
    const taxable = Math.round(gross / (1 + rate / 100));
    return { taxable, tax: gross - taxable, total: gross };
  }
  const tax = Math.round((gross * rate) / 100);
  return { taxable: gross, tax, total: gross + tax };
}

export function estimateInvoice(lines: InvoiceLineDraft[], pricesIncludeTax = false) {
  return lines.reduce(
    (sum, line) => {
      const e = estimateLine(line, pricesIncludeTax);
      return { taxable: sum.taxable + e.taxable, tax: sum.tax + e.tax, total: sum.total + e.total };
    },
    { taxable: 0, tax: 0, total: 0 },
  );
}

/** Lines with something in them, as the API takes them; a field left blank is left to the product's default. */
export function toInvoiceItems(lines: InvoiceLineDraft[]): InvoiceLinePayload[] {
  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  return lines
    .filter((l) => l.productId || l.description.trim())
    .map((l) => ({
      ...(l.productId ? { productId: l.productId } : {}),
      ...(l.description.trim() ? { description: l.description.trim() } : {}),
      quantity: Number(l.quantity) || 0,
      ...(num(l.unitPrice) !== undefined ? { unitPrice: num(l.unitPrice) } : {}),
      ...(num(l.discountAmount) !== undefined ? { discountAmount: num(l.discountAmount) } : {}),
      ...(num(l.gstRate) !== undefined ? { gstRate: num(l.gstRate) } : {}),
      ...(l.serviceStart && l.serviceEnd ? { serviceStartDate: l.serviceStart, serviceEndDate: l.serviceEnd } : {}),
      ...(l.isFree ? { unitPrice: 0, isFree: true } : {}),
      // B3.1c-2: only a line in another unit names it (a stock-unit line sends what it always did).
      ...(l.productId && l.uom?.trim() && (l.uomFactor ?? 1) !== 1 ? { uom: l.uom.trim() } : {}),
    }));
}

/** The first problem that stops the lines being sent, or null. */
export function invoiceLinesProblem(lines: InvoiceLineDraft[]): string | null {
  const used = lines.filter((l) => l.productId || l.description.trim());
  if (!used.length) return 'Add at least one line';
  for (const [i, l] of used.entries()) {
    if (!(Number(l.quantity) > 0)) return `Line ${i + 1}: enter a quantity`;
    if (!l.productId && l.unitPrice.trim() === '') return `Line ${i + 1}: enter a unit price`;
    if (Boolean(l.serviceStart) !== Boolean(l.serviceEnd)) return `Line ${i + 1}: give the service period's start and end`;
    if (l.serviceStart && l.serviceEnd && l.serviceEnd < l.serviceStart) return `Line ${i + 1}: the service period ends before it starts`;
  }
  return null;
}

export const formatPaise = (p: number) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
