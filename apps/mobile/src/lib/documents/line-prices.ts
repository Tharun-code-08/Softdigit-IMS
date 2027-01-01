/**
 * Prices of order and quotation lines where none was typed. The server says what they are (price
 * lists, then pricing rules: `POST /pricing/resolve`); the phone only asks and sends the answer back.
 */
import { describeError, type FieldErrors } from '@/lib/errors';
import type { SaleLineDraft } from './sale-lines';

export type PriceRequest = {
  customerId: string;
  shopId?: string;
  date?: string;
  lines: { key: string; productId: string; quantity: number }[];
};

const quantityOf = (value: string) => Number(value.replace(/,/g, '').trim());
/** The server is asked for the price of the unit that the product is kept in, so a line that counts in another one is not among them. */
const needsPrice = (line: SaleLineDraft) => Boolean(line.productId) && !line.isFree && !line.isOtherUnit && !line.unitPrice.trim() && quantityOf(line.quantity) >= 0.001;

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

/**
 * A price that this person may not change, at its line and by the names of a form with `lines`: "The suggested price is 100.00, and your
 * role may not change it." The server names the line in its sentence.
 */
export function refusedPrice(error: unknown): FieldErrors {
  const { code, message } = describeError(error);
  const named = code === 'PRICE_OVERRIDE_NOT_ALLOWED' ? /^Line (\d+): (.+)$/.exec(message) : null;
  if (!named) return {};
  const [, line, said] = named;
  return { [`lines.${Number(line) - 1}.unitPrice`]: said.charAt(0).toUpperCase() + said.slice(1) };
}

/** The lines as they are sent: one with no typed price takes the server's rate in place of the product's own. */
export function withRates(lines: readonly SaleLineDraft[], rates: Record<string, number>): SaleLineDraft[] {
  return lines.map((l) => (needsPrice(l) && l.key in rates ? { ...l, defaultPrice: String(rates[l.key]) } : l));
}
