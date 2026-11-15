import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

const DAY = 86_400_000;
const ZERO = new Prisma.Decimal(0);
/** Ten years of months: a service period longer than that is surely a typing slip. */
export const MAX_DEFERRAL_MONTHS = 120;

export type DeferralSlice = { periodStart: Date; periodEnd: Date; days: number; amount: Prisma.Decimal };

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Days from start to end, both included (calendar dates at midnight UTC). */
export const daysBetween = (start: Date, end: Date) => Math.round((end.getTime() - start.getTime()) / DAY) + 1;

/** A service period as given on a line: both dates or neither, the end not before the start, at most ten years. */
export function servicePeriod(start: string | Date | null | undefined, end: string | Date | null | undefined, at: string): { start: Date; end: Date } | null {
  if (!start && !end) return null;
  if (!start || !end) throw new BadRequestException(`${at}: give the service period's start and end`);
  const from = typeof start === 'string' ? new Date(`${start.slice(0, 10)}T00:00:00.000Z`) : start;
  const to = typeof end === 'string' ? new Date(`${end.slice(0, 10)}T00:00:00.000Z`) : end;
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new BadRequestException(`${at}: the service period's dates are not dates`);
  if (to.getTime() < from.getTime()) throw new BadRequestException(`${at}: the service period ends (${iso(to)}) before it starts (${iso(from)})`);
  const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth()) + 1;
  if (months > MAX_DEFERRAL_MONTHS) throw new BadRequestException(`${at}: a service period runs at most ${MAX_DEFERRAL_MONTHS / 12} years`);
  return { start: from, end: to };
}

/**
 * How a deferred amount is recognized (accounting roadmap 6.4): over its service period by days, one slice for each
 * calendar month the period touches (the first and the last may be part months). Each slice is its share of the days,
 * rounded half up to the paisa; the last takes what is left, so the slices add up to the amount exactly.
 */
export function deferralSlices(amount: Prisma.Decimal.Value, start: Date, end: Date): DeferralSlice[] {
  const total = new Prisma.Decimal(amount);
  if (end.getTime() < start.getTime()) throw new BadRequestException('The service period ends before it starts');
  const totalDays = daysBetween(start, end);
  const slices: DeferralSlice[] = [];
  let cursor = start;
  let given = ZERO;
  while (cursor.getTime() <= end.getTime()) {
    const monthEnd = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
    const periodEnd = monthEnd.getTime() < end.getTime() ? monthEnd : end;
    const days = daysBetween(cursor, periodEnd);
    const last = periodEnd.getTime() === end.getTime();
    const share = last ? total.sub(given) : total.mul(days).div(totalDays).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    slices.push({ periodStart: cursor, periodEnd, days, amount: share });
    given = given.add(share);
    cursor = new Date(periodEnd.getTime() + DAY);
  }
  return slices;
}
