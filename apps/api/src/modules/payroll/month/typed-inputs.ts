import { ConflictException } from '@nestjs/common';
import { type HrPayInput, Prisma } from '@prisma/client';
import { checkedPayMonth, monthInWords } from '../pay-months';

/**
 * What HR types for a person and a month in place of days from attendance. No database here. A number has no date: it counts at
 * the average of the month.
 */
export const NUMBER_KINDS = ['UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS'] as const;
export type NumberKind = (typeof NUMBER_KINDS)[number];
export const isNumberKind = (kind: HrPayInput['kind']): kind is NumberKind => (NUMBER_KINDS as readonly string[]).includes(kind);

/** Only what still counts: nothing that was taken out. */
export type MonthInput = Pick<HrPayInput, 'id' | 'kind' | 'componentId' | 'amount' | 'number' | 'missedMonth' | 'paidBy' | 'consent' | 'enteredAt'>;

/** How somebody works and is paid in a month. */
export type Works = {
  name: string;
  /** Its first day. */
  month: Date;
  /** On how many days of it they work here. */
  days: number;
  /** Whether an earning is paid so on one of these days. */
  perMonth: boolean;
  perHour: boolean;
  /** A manager, or somebody whose work is travelling, on each of these days. */
  noExtras: boolean;
  /** The days of the month come from attendance. So many working days were before it began in the shop: only for these something is typed. */
  untimed?: number;
};

/** The numbers that count for this person. The hours are also what the pay of a month is divided by for extra time. */
export function numbersFor({ perMonth, perHour, noExtras, untimed }: Works): NumberKind[] {
  if (untimed !== undefined) return untimed ? ['UNPAID_DAYS', 'HOURS'] : [];
  const counts: Record<NumberKind, boolean> = {
    UNPAID_DAYS: perMonth, HOURS: perHour || !noExtras, EXTRA_HOURS: !noExtras, HOLIDAYS_WORKED: !noExtras, FREE_DAYS: perHour && !noExtras,
  };
  return NUMBER_KINDS.filter((kind) => counts[kind]);
}

const inDays = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;
const HOURS_A_DATE = 24;
/** The smallest number, the step from one to the next, and how the page says it. `most` is the number of days, or of the hours in them. */
const LIMITS: Record<NumberKind, { least: number; step: number; inHours?: true; limits: (most: number) => string }> = {
  // 0 says that every day was worked, which is asked about somebody who had left and came back.
  UNPAID_DAYS: { least: 0, step: 0.5, limits: (most) => `0 to ${inDays(most)}, whole or half` },
  FREE_DAYS: { least: 0.5, step: 0.5, limits: (most) => `0.5 to ${inDays(most)}, whole or half` },
  HOLIDAYS_WORKED: { least: 1, step: 1, limits: (most) => `1 to ${most} whole ${most === 1 ? 'day' : 'days'}` },
  HOURS: { least: 0, step: 0.01, inHours: true, limits: (most) => `0 to ${most} hours` },
  EXTRA_HOURS: { least: 0.01, step: 0.01, inHours: true, limits: (most) => `0.01 to ${most} hours` },
};

/** What is wrong with a number for this person and month, with the field of the page it belongs to. */
export function wrongNumber(kind: NumberKind, number: Prisma.Decimal, works: Works): { field: 'kind' | 'number'; text: string } | null {
  const { name, month, untimed } = works;
  const days = untimed ?? works.days;
  if (!numbersFor(works).includes(kind)) return { field: 'kind', text: `This does not count for ${name}${whyNot(kind, works)}` };
  const { least, step, inHours, limits } = LIMITS[kind];
  const most = inHours ? days * HOURS_A_DATE : days;
  if (number.gte(least) && number.lte(most) && number.mod(step).isZero()) return null;
  return { field: 'number', text: `Type ${limits(most)}. ${untimed === undefined ? `${name} works here on ${inDays(days)} of ${monthInWords(month)}` : `It is for the ${inDays(days)} of ${name} before attendance began`}.` };
}

function whyNot(kind: NumberKind, { month, perMonth, perHour, untimed }: Works): string {
  if (untimed !== undefined) return `: the days of ${monthInWords(month)} come from attendance.`;
  if (kind === 'UNPAID_DAYS' && !perMonth) return ', who is paid per hour.';
  if (kind === 'FREE_DAYS' && !perHour) return ', who is paid per month.';
  return ': managers and people whose work is travelling get no extra time, no double pay for a holiday and no free days.';
}

/** `hours`: null when nobody has typed them, which is not the same as 0. */
export type TypedDays = { from: 'TYPED'; unpaidDays: Prisma.Decimal; hours: Prisma.Decimal | null; extraHours: Prisma.Decimal; holidaysWorked: Prisma.Decimal; freeDays: Prisma.Decimal };

export function typedDays(inputs: readonly MonthInput[]): TypedDays {
  const typed = (kind: NumberKind) => inputs.find((input) => input.kind === kind)?.number ?? null;
  const orNone = (kind: NumberKind) => typed(kind) ?? new Prisma.Decimal(0);
  return {
    from: 'TYPED', unpaidDays: orNone('UNPAID_DAYS'), hours: typed('HOURS'), extraHours: orNone('EXTRA_HOURS'), holidaysWorked: orNone('HOLIDAYS_WORKED'), freeDays: orNone('FREE_DAYS'),
  };
}

/** A month for which something can be typed, such as '2027-01'. */
export function inputMonth(month: string, firstMonth: Date | null, today: Date): Date {
  if (!firstMonth) throw new ConflictException({ message: 'The new payroll has not been started.', code: 'NOT_STARTED' });
  return checkedPayMonth('month', month, today, firstMonth);
}
