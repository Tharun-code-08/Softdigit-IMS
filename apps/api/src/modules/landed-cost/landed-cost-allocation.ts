import { Prisma } from '@prisma/client';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);

/**
 * B3.4a: spreads `total` over lines in proportion to their weights, in paise, so the shares add up to the total
 * exactly (the rounding difference goes to the heaviest line). Lines with no weight get nothing.
 */
export function spreadCharges(total: Prisma.Decimal.Value, weights: Prisma.Decimal.Value[]): Prisma.Decimal[] {
  const sum = weights.reduce<Prisma.Decimal>((a, w) => a.plus(w), ZERO);
  if (sum.lte(0)) throw new Error('Nothing to spread the charges over');
  const shares = weights.map((w) => D(total).mul(w).div(sum).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP));
  const diff = D(total).minus(shares.reduce<Prisma.Decimal>((a, s) => a.plus(s), ZERO));
  if (!diff.isZero()) {
    let heaviest = 0;
    weights.forEach((w, i) => {
      if (D(w).gt(weights[heaviest])) heaviest = i;
    });
    shares[heaviest] = shares[heaviest].plus(diff);
  }
  return shares;
}

/**
 * Hands out a pool of stock still on hand to lines in order, each up to its own quantity: what each line still has
 * in stock. (For average-cost shops the newest receipts go first, as the oldest stock is taken to be sold first.)
 */
export function onHandPerLine(pool: Prisma.Decimal.Value, quantities: Prisma.Decimal.Value[]): Prisma.Decimal[] {
  let left = Prisma.Decimal.max(D(pool), ZERO);
  return quantities.map((q) => {
    const take = Prisma.Decimal.min(D(q), left);
    left = left.minus(take);
    return take;
  });
}

/** A line's share split between stock still on hand and goods already sold, in paise. */
export function splitShare(share: Prisma.Decimal, onHand: Prisma.Decimal, quantity: Prisma.Decimal) {
  if (quantity.lte(0)) return { stock: ZERO, cogs: share };
  const stock = share.mul(Prisma.Decimal.min(onHand, quantity)).div(quantity).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return { stock, cogs: share.minus(stock) };
}
