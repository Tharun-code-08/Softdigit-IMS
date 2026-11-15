import { Prisma } from '@prisma/client';
import { daysBetween } from '../deferred/deferred-schedule';

const ZERO = new Prisma.Decimal(0);

/**
 * The depreciation of a month cut short by a disposal: its share by days from the month's start to the day of
 * disposal (the whole of it when that is the month's last day).
 */
export function partMonth(line: { periodStart: Date; periodEnd: Date; amount: Prisma.Decimal.Value }, on: Date): Prisma.Decimal {
  const amount = new Prisma.Decimal(line.amount);
  if (on.getTime() >= line.periodEnd.getTime()) return amount;
  if (on.getTime() < line.periodStart.getTime()) return ZERO;
  return amount.mul(daysBetween(line.periodStart, on)).div(daysBetween(line.periodStart, line.periodEnd)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export type DisposalFigures = { bookValue: Prisma.Decimal; proceeds: Prisma.Decimal; /** Positive: a gain over book value; negative: a loss. */ gainLoss: Prisma.Decimal };

/** What a disposal comes to: the book value given up (cost less all depreciation), against what it fetched. */
export function disposalFigures(input: { grossCost: Prisma.Decimal.Value; depreciated: Prisma.Decimal.Value; proceeds: Prisma.Decimal.Value }): DisposalFigures {
  const bookValue = new Prisma.Decimal(input.grossCost).sub(input.depreciated);
  const proceeds = new Prisma.Decimal(input.proceeds);
  return { bookValue, proceeds, gainLoss: proceeds.sub(bookValue) };
}

export type DisposalLine = { account: 'ASSET' | 'ACCUMULATED' | 'PROCEEDS' | 'GAIN_LOSS'; /** Debit positive, credit negative. */ amount: Prisma.Decimal };

/**
 * The disposal voucher: the asset's cost leaves the fixed asset account and its depreciation leaves accumulated
 * depreciation; what it fetched comes into cash or bank; the difference is the gain (a credit) or loss (a debit).
 */
export function disposalLines(input: { grossCost: Prisma.Decimal.Value; depreciated: Prisma.Decimal.Value; proceeds: Prisma.Decimal.Value }): DisposalLine[] {
  const { gainLoss, proceeds } = disposalFigures(input);
  const lines: DisposalLine[] = [
    { account: 'ASSET', amount: new Prisma.Decimal(input.grossCost).neg() },
    { account: 'ACCUMULATED', amount: new Prisma.Decimal(input.depreciated) },
    { account: 'PROCEEDS', amount: proceeds },
    { account: 'GAIN_LOSS', amount: gainLoss.neg() },
  ];
  return lines.filter((l) => !l.amount.eq(0));
}
