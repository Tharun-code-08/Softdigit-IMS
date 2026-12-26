import { Prisma } from '@prisma/client';
import { type RosterPerson, shopOn } from '../../hr-setup/roster-day';
import type { Span } from '../month/month-lines';
import { dayAfter } from '../pay-lines';

/** How the amounts of a payslip are split by shop and by part. No database here. */

/** By the last day in each shop, so the last one holds the last employed day. Never empty. */
export type ShopDays = { shopId: string; days: number }[];

/**
 * How many employed days of the month of a payslip belong to which shop. `employed`: null when there is none, because pay can come after
 * the last day. Then the shop of the last employed day before the month counts.
 */
export function shopDaysOf(homeShops: RosterPerson['homeShops'], { employed, lastBefore }: { employed: Span | null; lastBefore: Date | null }, defaultShopId: string): ShopDays {
  const shopOf = (day: Date) => shopOn({ homeShops }, day) ?? defaultShopId;
  if (!employed) return [{ shopId: lastBefore ? shopOf(lastBefore) : defaultShopId, days: 1 }];
  const days = new Map<string, number>();
  for (let day = employed.first; day <= employed.last; day = dayAfter(day)) {
    const shopId = shopOf(day);
    const before = days.get(shopId) ?? 0;
    // Behind the others, because this is the newest day so far.
    days.delete(shopId);
    days.set(shopId, before + 1);
  }
  return [...days].map(([shopId, count]) => ({ shopId, days: count }));
}

const paiseOf = (amount: Prisma.Decimal) => {
  const paise = amount.times(100);
  if (!paise.isInteger()) throw new Error('An amount for the books has more than two decimals');
  return BigInt(paise.toFixed(0));
};
const amountOf = (paise: bigint) => new Prisma.Decimal(paise.toString()).div(100);

/** Every share but the last is cut toward zero, and the last one is what is left, so they always add up. In whole paise, so nothing is lost on the way. */
function shares(amount: Prisma.Decimal, weights: bigint[]): Prisma.Decimal[] {
  const whole = paiseOf(amount);
  const all = weights.reduce((sum, weight) => sum + weight, 0n);
  if (all === 0n) throw new Error('Nothing to split an amount by');
  // A bigint is cut toward zero by itself.
  const cut = weights.slice(0, -1).map((weight) => (whole * weight) / all);
  return [...cut, whole - cut.reduce((sum, share) => sum + share, 0n)].map(amountOf);
}

export function splitByDays(amount: Prisma.Decimal, shops: ShopDays): { shopId: string; amount: Prisma.Decimal }[] {
  const amounts = shares(amount, shops.map(({ days }) => BigInt(days)));
  return shops.map(({ shopId }, i) => ({ shopId, amount: amounts[i] }));
}

/** By the amounts of the parts, with their sign. When these are the whole amount, each gets exactly its own. */
export function splitByParts(amount: Prisma.Decimal, parts: readonly { componentId: string | null; amount: Prisma.Decimal }[]): { componentId: string | null; amount: Prisma.Decimal }[] {
  const weights = parts.map((part) => paiseOf(part.amount));
  if (weights.reduce((sum, weight) => sum + weight, 0n) === 0n) return [{ componentId: null, amount }];
  const amounts = shares(amount, weights);
  return parts.map(({ componentId }, i) => ({ componentId, amount: amounts[i] }));
}
