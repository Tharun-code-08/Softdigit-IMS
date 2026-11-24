import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PricedLine } from './pricing-engine';

/**
 * B2.1c: how a sales document line takes the rate the price lists and rules suggest.
 *
 * - A line without a rate takes the suggestion. A line whose rate differs is manual, and changing a
 *   suggested rate needs `pricing:override`.
 * - Edits never reprice: a line whose product and rate match a line already on the document keeps
 *   that line's suggestion and flags, and keeping it never needs the permission.
 * - A free line (rate 0) needs free units earned by the same product's priced lines (the engine's
 *   free quantity), or no more than the document already gave free.
 */

/** B3.1c-3: `pricingUom`/`pricingFactor`: the unit a converted line was entered in, and stock units to one. */
export type PricingLineIn = { productId?: string | null; quantity: number; uom?: string | null; unitPrice?: number | null; isFree?: boolean | null; pricingUom?: string | null; pricingFactor?: number | null };

/** A line as stored on the document before this change. */
export type StoredLinePricing = {
  productId: string | null;
  quantity: number;
  unitPrice: number;
  suggestedRate: number | null;
  priceListId: string | null;
  pricingRuleIds: string[];
  rateManual: boolean;
  isFree: boolean;
};

export type LinePricing = {
  /** The rate to charge; null only for a line the caller prices itself (no product, pricing off and no rate sent). */
  unitPrice: number | null;
  suggestedRate: number | null;
  priceListId: string | null;
  pricingRuleIds: string[];
  rateManual: boolean;
  isFree: boolean;
};

export const NO_PRICING = { suggestedRate: null, priceListId: null, pricingRuleIds: [] as string[], rateManual: false, isFree: false };

const CENT = 0.005;
const same = (a: number, b: number) => Math.abs(a - b) < CENT;

/** The line's pricing columns, as Prisma writes them. */
export function pricingColumns(p: Omit<LinePricing, 'unitPrice'>) {
  return {
    suggestedRate: p.suggestedRate === null ? null : new Prisma.Decimal(p.suggestedRate),
    priceListId: p.priceListId,
    pricingRuleIds: p.pricingRuleIds,
    rateManual: p.rateManual,
    isFree: p.isFree,
  };
}

/** A stored line's pricing columns, read back for `decideLinePricing`'s `previous`. */
export function storedPricing(row: {
  productId: string | null;
  quantity: Prisma.Decimal | number;
  unitPrice: Prisma.Decimal | number;
  suggestedRate: Prisma.Decimal | number | null;
  priceListId: string | null;
  pricingRuleIds: string[] | null;
  rateManual: boolean;
  isFree: boolean;
}): StoredLinePricing {
  return {
    productId: row.productId,
    quantity: Number(row.quantity),
    unitPrice: Number(row.unitPrice),
    suggestedRate: row.suggestedRate === null ? null : Number(row.suggestedRate),
    priceListId: row.priceListId,
    pricingRuleIds: row.pricingRuleIds ?? [],
    rateManual: row.rateManual,
    isFree: row.isFree,
  };
}

/**
 * Prices a document's lines. `priced` holds the engine's result for each priced line, by index
 * (lines with a product that are not free).
 */
export function decideLinePricing(lines: PricingLineIn[], priced: ReadonlyMap<number, PricedLine>, previous: StoredLinePricing[], canOverride: boolean): LinePricing[] {
  const unused = previous.filter((p) => !p.isFree);
  const out: LinePricing[] = new Array(lines.length);
  const earned = new Map<string, { qty: number; ruleIds: Set<string> }>();

  lines.forEach((line, i) => {
    if (line.isFree) return;
    const engine = line.productId ? priced.get(i) : undefined;
    if (!line.productId || !engine) {
      out[i] = { unitPrice: line.unitPrice ?? null, ...NO_PRICING };
      return;
    }
    if (engine.freeQty > 0) {
      const e = earned.get(line.productId) ?? { qty: 0, ruleIds: new Set<string>() };
      e.qty += engine.freeQty;
      engine.appliedRuleIds.forEach((id) => e.ruleIds.add(id));
      earned.set(line.productId, e);
    }
    const sent = line.unitPrice ?? null;
    const match = sent === null ? -1 : unused.findIndex((p) => p.productId === line.productId && same(p.unitPrice, sent));
    if (match >= 0) {
      const kept = unused.splice(match, 1)[0];
      out[i] = { unitPrice: sent, suggestedRate: kept.suggestedRate, priceListId: kept.priceListId, pricingRuleIds: kept.pricingRuleIds, rateManual: kept.rateManual, isFree: false };
      return;
    }
    const suggestion = engine.rate;
    // A line entered in another unit with no rate sells at its unit's suggestion exactly (1,900 a box is 158.333… a piece).
    const unitPrice = sent ?? (engine.entryRate !== undefined && line.pricingFactor ? engine.entryRate / line.pricingFactor : suggestion);
    const manual = !same(unitPrice, suggestion);
    if (manual && !canOverride) {
      throw new ForbiddenException({
        code: 'PRICE_OVERRIDE_NOT_ALLOWED',
        message: `Line ${i + 1}: the suggested price is ${suggestion.toFixed(2)}, and your role may not change it`,
        line: i + 1,
        suggestedRate: suggestion,
      });
    }
    out[i] = {
      unitPrice,
      suggestedRate: suggestion,
      priceListId: engine.baseSource.type === 'PRICE_LIST' ? engine.baseSource.priceListId : null,
      pricingRuleIds: engine.appliedRuleIds,
      rateManual: manual,
      isFree: false,
    };
  });

  const previousFree = new Map<string, { qty: number; ruleIds: string[] }>();
  for (const p of previous) {
    if (!p.isFree || !p.productId) continue;
    const e = previousFree.get(p.productId) ?? { qty: 0, ruleIds: [] };
    e.qty += p.quantity;
    e.ruleIds = [...new Set([...e.ruleIds, ...p.pricingRuleIds])];
    previousFree.set(p.productId, e);
  }
  const given = new Map<string, number>();
  lines.forEach((line, i) => {
    if (!line.isFree) return;
    if (!line.productId) throw new BadRequestException(`Line ${i + 1}: a free line needs its product`);
    if ((line.unitPrice ?? 0) !== 0) throw new BadRequestException(`Line ${i + 1}: a free line has no price`);
    const total = (given.get(line.productId) ?? 0) + line.quantity;
    given.set(line.productId, total);
    const now = earned.get(line.productId);
    const before = previousFree.get(line.productId);
    const allowed = Math.max(now?.qty ?? 0, before?.qty ?? 0);
    if (total > allowed + 1e-9) {
      throw new BadRequestException(
        allowed > 0 ? `Line ${i + 1}: the lines of this product earn ${allowed} free, not ${total}` : `Line ${i + 1}: no pricing rule gives this product free`,
      );
    }
    const ruleIds = now && now.qty >= total ? [...now.ruleIds] : (before?.ruleIds ?? [...(now?.ruleIds ?? [])]);
    out[i] = { unitPrice: 0, suggestedRate: 0, priceListId: null, pricingRuleIds: ruleIds, rateManual: false, isFree: true };
  });
  return out;
}
