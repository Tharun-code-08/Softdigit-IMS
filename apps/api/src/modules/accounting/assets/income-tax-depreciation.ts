import { Prisma } from '@prisma/client';
import { daysBetween } from '../deferred/deferred-schedule';

const ZERO = new Prisma.Decimal(0);

export type TaxBlock = { id: string; name: string; /** The block's Income Tax rate, in %. */ rate: Prisma.Decimal.Value };

export type TaxAsset = {
  blockId: string;
  purchaseDate: Date;
  grossCost: Prisma.Decimal.Value;
  /** Its written-down value for Income Tax at the start of the first year reported (used only when bought before it). */
  openingWdv: Prisma.Decimal.Value;
  disposalDate: Date | null;
  /** What it fetched (nothing when scrapped). */
  disposalProceeds: Prisma.Decimal.Value | null;
};

export type TaxYear = { label: string; start: Date; end: Date };

export type BlockYear = {
  opening: Prisma.Decimal;
  /** Bought in the year and used for 180 days or more: depreciated at the full rate. */
  additionsFull: Prisma.Decimal;
  /** Bought in the year and used for fewer than 180 days: depreciated at half the rate. */
  additionsHalf: Prisma.Decimal;
  /** What the assets sold in the year fetched. */
  proceeds: Prisma.Decimal;
  depreciation: Prisma.Decimal;
  closing: Prisma.Decimal;
  /** Proceeds over the block's value: taxed as a short-term capital gain; the block closes at nil. */
  capitalGain: Prisma.Decimal;
  /** The block's value left when its last asset is gone: a short-term capital loss; no depreciation that year. */
  capitalLoss: Prisma.Decimal;
};

/** Days of use that earn the full rate in the year of purchase (fewer: half the rate). */
export const FULL_RATE_DAYS = 180;

/**
 * Income Tax depreciation, year by year, for one block of assets (accounting roadmap 7.1b; a report only): written
 * down value, on the block as a whole.
 * - Opening value, plus the cost of what was bought in the year, less what was sold in the year fetched.
 * - The rate on that; half the rate on additions used for fewer than 180 days in the year.
 * - Proceeds over the block's value are a capital gain and the block closes at nil; a block whose last asset is gone
 *   closes at nil with what was left as a capital loss.
 * `years` run consecutively from the first year reported; assets bought before it come in at their opening value.
 */
export function blockYears(block: TaxBlock, assets: TaxAsset[], years: TaxYear[]): BlockYear[] {
  const rate = new Prisma.Decimal(block.rate);
  const mine = assets.filter((a) => a.blockId === block.id);
  const out: BlockYear[] = [];
  if (!years.length) return out;
  const first = years[0].start;
  let opening = mine
    .filter((a) => a.purchaseDate.getTime() < first.getTime() && !(a.disposalDate && a.disposalDate.getTime() < first.getTime()))
    .reduce((sum, a) => sum.add(a.openingWdv), ZERO);

  for (const year of years) {
    const within = (d: Date | null) => d !== null && d.getTime() >= year.start.getTime() && d.getTime() <= year.end.getTime();
    let additionsFull = ZERO;
    let additionsHalf = ZERO;
    for (const a of mine.filter((x) => within(x.purchaseDate))) {
      if (daysBetween(a.purchaseDate, year.end) >= FULL_RATE_DAYS) additionsFull = additionsFull.add(a.grossCost);
      else additionsHalf = additionsHalf.add(a.grossCost);
    }
    const proceeds = mine.filter((a) => within(a.disposalDate)).reduce((sum, a) => sum.add(a.disposalProceeds ?? 0), ZERO);
    const base = opening.add(additionsFull).add(additionsHalf).sub(proceeds);
    const assetsLeft = mine.filter((a) => a.purchaseDate.getTime() <= year.end.getTime() && !(a.disposalDate && a.disposalDate.getTime() <= year.end.getTime())).length;
    const row: BlockYear = { opening, additionsFull, additionsHalf, proceeds, depreciation: ZERO, closing: ZERO, capitalGain: ZERO, capitalLoss: ZERO };
    if (base.lte(0)) {
      row.capitalGain = base.neg();
    } else if (assetsLeft === 0) {
      row.capitalLoss = base;
    } else {
      // What was sold comes off the opening value and full-rate additions first; the half rate applies to what is left of the late additions.
      const halfPart = Prisma.Decimal.min(additionsHalf, base);
      const fullPart = base.sub(halfPart);
      row.depreciation = fullPart.mul(rate).div(100).add(halfPart.mul(rate).div(200)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      row.closing = base.sub(row.depreciation);
    }
    out.push(row);
    opening = row.closing;
  }
  return out;
}

/** The fiscal years from the one starting at `firstStart` to the one starting at `lastStart`, in order. */
export function taxYears(firstStart: Date, lastStart: Date): TaxYear[] {
  const years: TaxYear[] = [];
  for (let start = firstStart; start.getTime() <= lastStart.getTime(); start = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), 1))) {
    const end = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), 0));
    const label = start.getUTCMonth() === 0 ? String(start.getUTCFullYear()) : `${start.getUTCFullYear()}-${String((start.getUTCFullYear() + 1) % 100).padStart(2, '0')}`;
    years.push({ label, start, end });
    if (years.length > 200) break;
  }
  return years;
}
