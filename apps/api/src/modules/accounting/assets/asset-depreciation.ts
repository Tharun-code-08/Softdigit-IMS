import { DepreciationMethod, Prisma } from '@prisma/client';
import { daysBetween, deferralSlices, type DeferralSlice } from '../deferred/deferred-schedule';

const DAY = 86_400_000;
const ZERO = new Prisma.Decimal(0);
/** A hundred years of months: longer is surely a typing slip. */
export const MAX_LIFE_MONTHS = 1200;

export type DepreciationInput = {
  method: DepreciationMethod;
  grossCost: Prisma.Decimal.Value;
  residualValue: Prisma.Decimal.Value;
  /** Depreciation already charged before the start date (an asset older than the books). */
  openingAccumulated: Prisma.Decimal.Value;
  startDate: Date;
  /** Months of useful life left from the start date. */
  usefulLifeMonths: number;
  /** 1-12: written-down-value depreciation is worked out fiscal year by fiscal year. */
  fiscalYearStartMonth: number;
};

/** The same day `months` later, or that month's last day when it is shorter. */
export function addMonths(date: Date, months: number): Date {
  const total = date.getUTCMonth() + months;
  const year = date.getUTCFullYear() + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), last)));
}

/** The last day of the useful life. */
export const lifeEnd = (startDate: Date, usefulLifeMonths: number) => new Date(addMonths(startDate, usefulLifeMonths).getTime() - DAY);

/** What is wrong with an asset's figures, or null. */
export function assetProblem(input: Omit<DepreciationInput, 'fiscalYearStartMonth' | 'startDate'>): string | null {
  const cost = new Prisma.Decimal(input.grossCost);
  const residual = new Prisma.Decimal(input.residualValue);
  const opening = new Prisma.Decimal(input.openingAccumulated);
  if (cost.lte(0)) return 'The cost must be more than zero';
  if (residual.lt(0)) return 'The residual value cannot be negative';
  if (opening.lt(0)) return 'Depreciation already charged cannot be negative';
  if (opening.add(residual).gt(cost)) return 'Depreciation already charged and the residual value come to more than the cost';
  if (!Number.isInteger(input.usefulLifeMonths) || input.usefulLifeMonths < 1 || input.usefulLifeMonths > MAX_LIFE_MONTHS) return `The useful life is 1 to ${MAX_LIFE_MONTHS} months`;
  if (input.method === DepreciationMethod.WRITTEN_DOWN_VALUE && residual.lte(0) && cost.sub(opening).gt(0)) {
    return 'The written-down-value method needs a residual value (it never reaches zero)';
  }
  return null;
}

/**
 * The yearly written-down-value rate that takes what is left of the cost to the residual value over the useful life:
 * 1 − (residual ÷ written-down value)^(1 ÷ years), as the Companies Act works it out. Null when it does not apply.
 */
export function wdvRate(input: Pick<DepreciationInput, 'grossCost' | 'residualValue' | 'openingAccumulated' | 'usefulLifeMonths'>): number | null {
  const wdv = new Prisma.Decimal(input.grossCost).sub(input.openingAccumulated).toNumber();
  const residual = new Prisma.Decimal(input.residualValue).toNumber();
  if (wdv <= 0 || residual <= 0 || residual >= wdv || input.usefulLifeMonths < 1) return null;
  return 1 - Math.pow(residual / wdv, 12 / input.usefulLifeMonths);
}

/** The fiscal year (first and last day) containing a date. */
export function fiscalYearOf(date: Date, startMonth: number): { start: Date; end: Date } {
  const year = date.getUTCMonth() + 1 >= startMonth ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  const start = new Date(Date.UTC(year, startMonth - 1, 1));
  return { start, end: new Date(Date.UTC(year + 1, startMonth - 1, 0)) };
}

/**
 * An asset's depreciation month by month (accounting roadmap 7.1), from its start date to the end of its useful
 * life, adding up to exactly its cost less what was already charged and its residual value.
 * - Straight line: by days over the useful life.
 * - Written-down value: each fiscal year takes the rate on what is left at its start (pro rata by days in the first
 *   and last years, the last taking what remains above the residual value), spread over the year's months by days.
 */
export function depreciationSchedule(input: DepreciationInput): DeferralSlice[] {
  const cost = new Prisma.Decimal(input.grossCost);
  const residual = new Prisma.Decimal(input.residualValue);
  let wdv = cost.sub(input.openingAccumulated);
  const depreciable = wdv.sub(residual);
  if (depreciable.lte(0)) return [];
  const end = lifeEnd(input.startDate, input.usefulLifeMonths);
  if (input.method === DepreciationMethod.STRAIGHT_LINE) return deferralSlices(depreciable, input.startDate, end).filter((s) => s.amount.gt(0));

  const rate = wdvRate(input);
  if (rate === null) return [];
  const slices: DeferralSlice[] = [];
  let cursor = input.startDate;
  while (cursor.getTime() <= end.getTime()) {
    const fy = fiscalYearOf(cursor, input.fiscalYearStartMonth);
    const last = fy.end.getTime() >= end.getTime();
    const segmentEnd = last ? end : fy.end;
    const left = wdv.sub(residual);
    const share = wdv.mul(rate).mul(daysBetween(cursor, segmentEnd)).div(daysBetween(fy.start, fy.end)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const amount = last ? left : Prisma.Decimal.min(share, left);
    if (amount.gt(0)) slices.push(...deferralSlices(amount, cursor, segmentEnd));
    wdv = wdv.sub(amount);
    cursor = new Date(segmentEnd.getTime() + DAY);
  }
  return slices.filter((s) => s.amount.gt(0));
}

/** The total of a schedule. */
export const scheduleTotal = (slices: { amount: Prisma.Decimal }[]) => slices.reduce((sum, s) => sum.add(s.amount), ZERO);
