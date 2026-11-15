import { Prisma } from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from a rate's date to the date it is used on (0 when entered for that day). */
export const rateAgeDays = (rateDate: Date, on: Date) => Math.round((on.getTime() - rateDate.getTime()) / DAY_MS);

/** A rate is stale when it is older than the allowed days on the date it is used. */
export const isStaleRate = (ageDays: number, staleDays: number) => ageDays > staleDays;

/** An amount in a foreign currency in the base currency at the rate, rounded half up to the base currency's decimals. */
export function toBase(amount: Prisma.Decimal.Value, rate: Prisma.Decimal.Value, decimals = 2): Prisma.Decimal {
  return new Prisma.Decimal(amount).mul(new Prisma.Decimal(rate)).toDecimalPlaces(decimals, Prisma.Decimal.ROUND_HALF_UP);
}
