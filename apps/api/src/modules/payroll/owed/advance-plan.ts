import { Prisma } from '@prisma/client';
import type { LawValues } from '../../hr-settings/law-values';
import { monthsLater } from '../pay-months';
import { later, rupees } from '../statutory/covers';

/** How much an advance can be, and how it is paid back. No database here. Months are the firsts of them. */
export type Limits = LawValues['ADVANCE_LIMITS'];
/** `open`: what is still to be taken. */
export type Advance = { id: string; givenOn: Date; monthlyCut: Prisma.Decimal; firstCut: Date; skipped: readonly Date[]; open: Prisma.Decimal };

const isIn = (months: readonly Date[], month: Date): boolean => months.some((one) => one.getTime() === month.getTime());
const roundedDown = (amount: Prisma.Decimal) => amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
const roundedUp = (amount: Prisma.Decimal) => amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_UP);

/** The highest new advance. `open`: what is left of all others of the person. */
export const mostAdvance = (fullMonth: Prisma.Decimal, open: Prisma.Decimal, { months }: Limits): Prisma.Decimal => Prisma.Decimal.max(0, roundedDown(fullMonth.times(months).minus(open)));
/** The highest cut from so much pay. */
export const mostCut = (pay: Prisma.Decimal, { part }: Limits): Prisma.Decimal => roundedDown(pay.div(part));

/** The months of a plan that are still ahead. `next`: the first one that is not paid yet. */
export function planMonths(next: Date, firstCut: Date, { cuts }: Limits): Date[] {
  const months: Date[] = [];
  for (let month = later(next, firstCut); month < monthsLater(firstCut, cuts); month = monthsLater(month, 1)) months.push(month);
  return months;
}

/** `left`: what is still to be taken. `before`: the plan that this one takes the place of; null for a new advance. */
type Plan = { left: Prisma.Decimal; cut: Prisma.Decimal; next: Date; firstCut: Date; skipped: readonly Date[]; before: { cut: Prisma.Decimal; skipped: readonly Date[] } | null };

/** Why a plan cannot be so, with the field it belongs to; null: it can. What stays as it was is not asked again. */
export function wrongPlan({ left, cut, next, firstCut, skipped, before }: Plan, fullMonth: Prisma.Decimal, limits: Limits): { field: 'monthlyCut' | 'skipped'; text: string } | null {
  const isSameCut = !!before?.cut.eq(cut);
  if (!isSameCut) {
    const most = mostCut(fullMonth, limits);
    if (cut.gt(most)) return { field: 'monthlyCut', text: `At most ${rupees(most)} a month, one third of the pay.` };
    if (cut.gt(left)) return { field: 'monthlyCut', text: `At most ${rupees(left)}: more is not left.` };
  }
  const isNewlySkipped = (month: Date) => isIn(skipped, month) && !isIn(before?.skipped ?? [], month);
  const months = planMonths(next, firstCut, limits);
  const open = months.filter((month) => !isIn(skipped, month));
  const cuts = left.div(cut).ceil();
  if (cuts.lte(open.length)) return null;
  // Small cuts, because the pay was small, can make a plan too long by themselves. More a month, or a month less that is skipped, is always better.
  const isFaster = !!before && cut.gte(before.cut) && !months.some(isNewlySkipped);
  if (isFaster) return null;
  if (isSameCut || cuts.lte(open.length + months.filter(isNewlySkipped).length)) {
    return { field: 'skipped', text: `With ${months.filter(isNewlySkipped).length > 1 ? 'these months' : 'this month'} skipped it is not paid back within ${limits.cuts} months.` };
  }
  const least = open.length ? roundedUp(left.div(open.length)) : left;
  return { field: 'monthlyCut', text: `At least ${rupees(least)} a month, so that it is paid back within ${limits.cuts} months.` };
}

/** What a payslip with so much pay takes, if there is room for it; null: nothing in this month. */
export function cutOf({ monthlyCut, firstCut, skipped, open }: Omit<Advance, 'id' | 'givenOn'>, pay: Prisma.Decimal, month: Date, limits: Limits): Prisma.Decimal | null {
  if (month < firstCut || isIn(skipped, month)) return null;
  const cut = Prisma.Decimal.min(monthlyCut, open, mostCut(pay, limits));
  return cut.gt(0) ? cut : null;
}
