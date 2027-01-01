/**
 * Prices of order and quotation lines where none was typed. The server says what they are (price
 * lists, then pricing rules: `POST /pricing/resolve`); the phone only asks and sends the answer back.
 */
import type { SaleLineDraft } from './sale-lines';

export type PriceRequest = {
  customerId: string;
  shopId?: string;
  date?: string;
  lines: { key: string; productId: string; quantity: number }[];
};

const quantityOf = (value: string) => Number(value.replace(/,/g, '').trim());
const needsPrice = (line: SaleLineDraft) => Boolean(line.productId) && !line.unitPrice.trim() && quantityOf(line.quantity) >= 0.001;

/** What to ask the server, or null when no line needs a price from it. */
export function priceRequest(context: { customerId?: string; shopId?: string; date?: string }, lines: readonly SaleLineDraft[]): PriceRequest | null {
  const asked = lines.filter(needsPrice).map((l) => ({ key: l.key, productId: l.productId as string, quantity: quantityOf(l.quantity) }));
  if (!context.customerId || !asked.length) return null;
  return { customerId: context.customerId, ...(context.shopId ? { shopId: context.shopId } : {}), ...(context.date ? { date: context.date } : {}), lines: asked };
}

/** The server's rates by line key, from its answer. */
export function ratesOf(answer: unknown): Record<string, number> {
  const lines = (answer as { lines?: unknown } | null | undefined)?.lines;
  const rates: Record<string, number> = {};
  if (!Array.isArray(lines)) return rates;
  for (const line of lines as { key?: unknown; rate?: unknown }[]) {
    if (typeof line?.key === 'string' && typeof line.rate === 'number' && Number.isFinite(line.rate)) rates[line.key] = line.rate;
  }
  return rates;
}

/** The lines as they are sent: one with no typed price takes the server's rate in place of the product's own. */
export function withRates(lines: readonly SaleLineDraft[], rates: Record<string, number>): SaleLineDraft[] {
  return lines.map((l) => (needsPrice(l) && l.key in rates ? { ...l, defaultPrice: String(rates[l.key]) } : l));
}
