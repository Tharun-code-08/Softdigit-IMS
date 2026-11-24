import type { PricedLine } from '@/hooks/use-pricing';

/**
 * B2.1c-2: the line editors take the rate the price lists and rules suggest.
 * A line changed by hand (`priceManual`) keeps its rate until "use suggested"; a free line keeps 0.
 */

/** `uomFactor` (B3.1c): stock units in the line's unit (12 for a box of 12); suggestions are per stock unit. */
export type PricedDraft = { productId: string; quantity: string; unitPrice: string; priceManual?: boolean; isFree?: boolean; uomFactor?: number; uom?: string };

const sameRate = (a: string, b: number) => Math.abs((Number(a) || 0) - b) < 0.005;
const factorOf = (line: PricedDraft) => (line.uomFactor && line.uomFactor > 0 ? line.uomFactor : 1);
/**
 * A suggested rate in the line's unit: the rate the lists set for that unit when there is one (B3.1c-3, rounded
 * once: 1,900 a box), else the rate per stock unit times the factor (50 a piece is 600 a box of 12).
 */
export const lineRate = (line: PricedDraft, s: number | { rate: number; entryRate?: number }) => {
  if (typeof s !== 'number' && s.entryRate !== undefined && factorOf(line) !== 1) return s.entryRate;
  return Math.round((typeof s === 'number' ? s : s.rate) * factorOf(line) * 100) / 100;
};

/**
 * The lines to ask `/pricing/resolve` about: priced lines with a product and a quantity (in stock units), keyed by
 * index; a line in another unit names it, so a list rate for that unit applies.
 */
export function suggestionRequest(lines: PricedDraft[]) {
  return lines.flatMap((l, i) =>
    l.productId && !l.isFree && Number(l.quantity) > 0
      ? [{ key: String(i), productId: l.productId, quantity: Number(l.quantity) * factorOf(l), ...(factorOf(l) !== 1 && l.uom ? { entryUom: l.uom, factor: factorOf(l) } : {}) }]
      : [],
  );
}

/**
 * The lines with each suggested rate filled in where the line was not changed by hand. Null when
 * nothing changes, so a caller can skip the state update.
 */
export function applySuggestions<T extends PricedDraft>(lines: T[], suggestions: ReadonlyMap<string, PricedLine>): T[] | null {
  let changed = false;
  const next = lines.map((line, i) => {
    const s = suggestions.get(String(i));
    if (!s || line.isFree || line.priceManual || s.productId !== line.productId || sameRate(line.unitPrice, lineRate(line, s))) return line;
    changed = true;
    return { ...line, unitPrice: lineRate(line, s).toFixed(2) };
  });
  return changed ? next : null;
}

/** Whether a line's rate differs from its suggestion (shown as changed by hand). */
export function isOffSuggestion(line: PricedDraft, suggestion: PricedLine | undefined): boolean {
  return Boolean(suggestion && !line.isFree && line.productId === suggestion.productId && !sameRate(line.unitPrice, lineRate(line, suggestion)));
}

export type FreeOffer = { productId: string; quantity: number };

/** Free units the priced lines earn that no free line takes yet, per product. */
export function freeOffers(lines: PricedDraft[], suggestions: ReadonlyMap<string, PricedLine>): FreeOffer[] {
  const earned = new Map<string, number>();
  lines.forEach((line, i) => {
    const s = suggestions.get(String(i));
    if (!line.isFree && s && s.productId === line.productId && s.freeQty > 0) earned.set(line.productId, (earned.get(line.productId) ?? 0) + s.freeQty);
  });
  for (const line of lines) {
    if (line.isFree && earned.has(line.productId)) earned.set(line.productId, earned.get(line.productId)! - (Number(line.quantity) || 0));
  }
  return [...earned].filter(([, qty]) => qty > 0).map(([productId, quantity]) => ({ productId, quantity }));
}
