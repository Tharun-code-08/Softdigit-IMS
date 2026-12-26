import { Prisma } from '@prisma/client';
import { roundMoney } from '../../common/utils/money';
import { dayAfter, daysInclusive, paidDays, type PayLineSpan } from './pay-lines';

/** `ownRunId`: the month of a run of the Owner's own. Its page opens by this id, because the address with the month is that of HR's. */
export type PayMonth = { start: Date; end: Date; days: number; ownRunId?: string; /** An earlier month in that run, whose page then has to be told which one. */ isEarlier?: boolean };

export type Employment = { joiningDate: Date | null; exitDate: Date | null };

/** A calendar month, 1-12: its first and last day, and how many days it has. */
export function payMonth(year: number, month: number): PayMonth {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  return { start, end, days: end.getUTCDate() };
}

/** The month of a day. */
export const monthOf = (day: Date): PayMonth => payMonth(day.getUTCFullYear(), day.getUTCMonth() + 1);

/** The days of the month the person was employed (joining and last day included), or null when there are none. */
export function employedDays({ joiningDate, exitDate }: Employment, month: PayMonth): { from: Date; to: Date } | null {
  const from = joiningDate && joiningDate > month.start ? joiningDate : month.start;
  const to = exitDate && exitDate < month.end ? exitDate : month.end;
  return to < from ? null : { from, to };
}

/** How many employed days of the month none of the lines pays. */
export function daysWithoutPay(lines: PayLineSpan[], employment: Employment, month: PayMonth): number {
  const employed = employedDays(employment, month);
  if (!employed) return 0;
  let unpaid = 0;
  for (let day = employed.from; day <= employed.to; day = dayAfter(day)) {
    if (!lines.some((line) => paidDays(line, { from: day, to: day }))) unpaid += 1;
  }
  return unpaid;
}

/**
 * One month's pay for one component: each line pays amount x (its days in the month) / (days in the month).
 * The parts are added exactly and rounded once, half up to 2 decimals, so a raise in the middle of a month never
 * loses or gains a paisa. Null when no line is paid on any employed day.
 */
export function componentMonthPay(
  lines: (PayLineSpan & { amount: Prisma.Decimal })[],
  employment: Employment,
  month: PayMonth,
): Prisma.Decimal | null {
  const employed = employedDays(employment, month);
  if (!employed) return null;
  let paid = false;
  let amountDays = new Prisma.Decimal(0);
  for (const line of lines) {
    const part = paidDays(line, employed);
    if (!part) continue;
    paid = true;
    amountDays = amountDays.add(line.amount.mul(daysInclusive(part.from, part.to ?? employed.to)));
  }
  return paid ? roundMoney(amountDays.div(month.days)) : null;
}
