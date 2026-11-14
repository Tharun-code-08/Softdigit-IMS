import { BadRequestException } from '@nestjs/common';
import { PaymentTermsDueBasis, Prisma } from '@prisma/client';

/** Pure rules for payment terms: what a template may say, the schedule it gives a document, and what is paid of it. */

export type TermsItem = { lineNo?: number; description?: string | null; portionPercent: Prisma.Decimal.Value; dueBasis: PaymentTermsDueBasis; creditDays: number };

/** A template's lines: at least one, each a positive portion and whole non-negative days, adding up to exactly 100%. */
export function checkTermsItems(items: TermsItem[]): void {
  if (!items.length) throw new BadRequestException('Payment terms need at least one line');
  let total = new Prisma.Decimal(0);
  items.forEach((item, i) => {
    const portion = new Prisma.Decimal(item.portionPercent);
    if (portion.lte(0) || portion.gt(100)) throw new BadRequestException(`Line ${i + 1}: the portion must be more than 0% and at most 100%`);
    if (!Number.isInteger(item.creditDays) || item.creditDays < 0 || item.creditDays > 3650) {
      throw new BadRequestException(`Line ${i + 1}: credit days must be a whole number from 0 to 3650`);
    }
    total = total.add(portion);
  });
  if (!total.eq(100)) throw new BadRequestException(`The portions add up to ${total.toFixed(2)}%; they must add up to 100%`);
}

const DAY = 86_400_000;
const dateOnly = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const monthEnd = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));

export type ScheduleRow = { lineNo: number; description: string | null; dueDate: Date; portionPercent: Prisma.Decimal; amount: Prisma.Decimal };

/**
 * The schedule a template gives a document: one row per line, due its credit
 * days after the document date (or after the end of the document's month), for
 * its portion of the total. Amounts are rounded to paise; the last row takes
 * the rounding difference so the rows add up to the total exactly.
 */
export function buildSchedule(items: TermsItem[], documentDate: Date, total: Prisma.Decimal.Value): ScheduleRow[] {
  const sorted = [...items].sort((a, b) => (a.lineNo ?? 0) - (b.lineNo ?? 0));
  const whole = new Prisma.Decimal(total);
  const base = dateOnly(documentDate);
  let assigned = new Prisma.Decimal(0);
  return sorted.map((item, i) => {
    const portion = new Prisma.Decimal(item.portionPercent);
    const last = i === sorted.length - 1;
    const amount = last ? whole.sub(assigned) : whole.mul(portion).div(100).toDecimalPlaces(2);
    assigned = assigned.add(amount);
    const from = item.dueBasis === PaymentTermsDueBasis.DAYS_AFTER_MONTH_END ? monthEnd(base) : base;
    return { lineNo: i + 1, description: item.description ?? null, dueDate: new Date(from.getTime() + item.creditDays * DAY), portionPercent: portion, amount };
  });
}

/** The latest due date of a schedule (the document's due date), or null for none. */
export const finalDueDate = (rows: { dueDate: Date }[]): Date | null => (rows.length ? new Date(Math.max(...rows.map((r) => r.dueDate.getTime()))) : null);

/**
 * What is paid of each schedule row, given how much of the document is settled
 * (payments and credits): settled money pays rows in due-date order.
 */
export function scheduleWithPaid<T extends { dueDate: Date; amount: Prisma.Decimal.Value }>(rows: T[], settled: Prisma.Decimal.Value) {
  let left = new Prisma.Decimal(settled);
  return [...rows]
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
    .map((row) => {
      const amount = new Prisma.Decimal(row.amount);
      const paid = Prisma.Decimal.max(Prisma.Decimal.min(left, amount), 0);
      left = left.sub(paid);
      return { ...row, paid, outstanding: amount.sub(paid) };
    });
}

/** Starting templates a company is given. */
export const DEFAULT_TERMS: { name: string; items: TermsItem[] }[] = [
  { name: 'Due on receipt', items: [{ portionPercent: 100, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 0 }] },
  { name: 'Net 15', items: [{ portionPercent: 100, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 15 }] },
  { name: 'Net 30', items: [{ portionPercent: 100, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 30 }] },
  { name: 'Net 45', items: [{ portionPercent: 100, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 45 }] },
  { name: '30 days after month end', items: [{ portionPercent: 100, dueBasis: 'DAYS_AFTER_MONTH_END', creditDays: 30 }] },
  {
    name: '50% advance, 50% in 30 days',
    items: [
      { description: 'Advance', portionPercent: 50, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 0 },
      { description: 'Balance', portionPercent: 50, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 30 },
    ],
  },
];
