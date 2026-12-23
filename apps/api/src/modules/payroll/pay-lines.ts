import type { PayLineEndReason, Prisma } from '@prisma/client';

/**
 * Which days a pay line is paid. The pay screen, Generate and the "not calculated" list all use this file,
 * so they can never disagree. Every date is a calendar day at UTC midnight, as `@db.Date` columns hold it.
 */
export type PayLineSpan = {
  effectiveFrom: Date;
  /** The last day it is paid, inclusive; null while it is open. */
  effectiveTo: Date | null;
  endReason: PayLineEndReason | null;
};

/** Days from `from` to `to`, both inclusive; null means no limit on that side. */
export type DaySpan = { from: Date | null; to: Date | null };

const DAY_MS = 24 * 60 * 60 * 1000;

export const dayBefore = (day: Date) => new Date(day.getTime() - DAY_MS);
export const dayAfter = (day: Date) => new Date(day.getTime() + DAY_MS);

/** Whole days from `from` to `to`, counting both. */
export const daysInclusive = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;

/** A `YYYY-MM-DD` string as a `@db.Date` value. */
export const parseDay = (value: string) => new Date(`${value}T00:00:00Z`);

export const formatDay = (day: Date) => day.toISOString().slice(0, 10);

/** Rows that can count for some day, for a query. Not `endReason: { not: 'CORRECTED' }`: SQL drops the NULLs there. */
export const NOT_CORRECTED = {
  OR: [{ endReason: null }, { endReason: { not: 'CORRECTED' as const } }],
} satisfies Prisma.EmployeeSalaryStructureLineWhereInput;

/** The part of `span` the line is paid for, or null when it is not paid on any of those days. */
export function paidDays(line: PayLineSpan, span: DaySpan): { from: Date; to: Date | null } | null {
  if (line.endReason === 'CORRECTED') return null;
  const from = span.from && span.from > line.effectiveFrom ? span.from : line.effectiveFrom;
  const to = !line.effectiveTo || (span.to && span.to < line.effectiveTo) ? span.to : line.effectiveTo;
  return to && to < from ? null : { from, to };
}

/** CURRENT is paid today, UPCOMING starts later; null is no longer paid (or never was). */
export function payLineState(line: PayLineSpan, today: Date): 'CURRENT' | 'UPCOMING' | null {
  if (!paidDays(line, { from: today, to: null })) return null;
  return line.effectiveFrom > today ? 'UPCOMING' : 'CURRENT';
}

/** One entry of an employee's pay for one component, as somebody typed it. */
export type PayLineEntry = {
  id: string;
  effectiveFrom: Date;
  createdAt: Date;
  /** The company's calendar day it was typed on: stored, because the company may change its time zone later. */
  typedOn: Date;
  /** The last day somebody typed for this line, and when. */
  endedOn: Date | null;
  endedAt: Date | null;
  /** When it was taken out as a mistake. */
  voidedAt: Date | null;
};

/** What follows for one entry from all entries of its employee and component. */
export type PayLineEnd = Pick<PayLineSpan, 'effectiveTo' | 'endReason'> & {
  /** When the entry that ended the line was typed. */
  supersededAt: Date | null;
};

/**
 * Works out how long every line is paid, by going through the entries of one employee and one component in the order
 * they were typed. Nothing else decides it, so taking an entry out leaves exactly what the other entries say.
 *
 * - A new amount from day F, typed on day T: lines that start on or after F are corrected, except planned ones, which
 *   start after both F and T. The new line runs until the day before the first planned one. A line still paid on F ends
 *   the day before.
 * - A last day L ends a line that would run to L or longer. A shorter line keeps its end.
 * - An entry taken out as a mistake is left out.
 */
export function replayPayLines(entries: PayLineEntry[]): Map<string, PayLineEnd> {
  const ends = new Map<string, PayLineEnd>(
    entries.map(({ id, voidedAt }) => [id, { effectiveTo: null, endReason: 'CORRECTED', supersededAt: voidedAt }]),
  );
  const events = entries
    .filter((entry) => !entry.voidedAt)
    .flatMap((entry) => [
      { entry, at: entry.createdAt, lastDay: null },
      // A line cannot be ended before it was typed, whatever the clocks said.
      ...(entry.endedOn && entry.endedAt
        ? [{ entry, at: entry.endedAt > entry.createdAt ? entry.endedAt : entry.createdAt, lastDay: entry.endedOn }]
        : []),
    ])
    .sort((a, b) => a.at.getTime() - b.at.getTime() || Number(!!a.lastDay) - Number(!!b.lastDay) || (a.entry.id < b.entry.id ? -1 : 1));

  const live = new Map<string, PayLineEntry>();
  for (const { entry, at, lastDay } of events) {
    if (lastDay) {
      const end = ends.get(entry.id)!;
      if (live.has(entry.id) && (!end.effectiveTo || end.effectiveTo >= lastDay)) {
        ends.set(entry.id, { effectiveTo: lastDay, endReason: 'REMOVED', supersededAt: at });
      }
      continue;
    }
    const from = entry.effectiveFrom;
    let firstPlanned: Date | null = null;
    for (const other of live.values()) {
      const { effectiveTo } = ends.get(other.id)!;
      if (other.effectiveFrom < from) {
        if (!effectiveTo || effectiveTo >= from) {
          ends.set(other.id, { effectiveTo: dayBefore(from), endReason: 'REPLACED', supersededAt: at });
        }
      } else if (other.effectiveFrom > from && other.effectiveFrom > entry.typedOn) {
        if (!firstPlanned || other.effectiveFrom < firstPlanned) firstPlanned = other.effectiveFrom;
      } else {
        ends.set(other.id, { effectiveTo: null, endReason: 'CORRECTED', supersededAt: at });
        live.delete(other.id);
      }
    }
    live.set(entry.id, entry);
    ends.set(
      entry.id,
      firstPlanned
        ? { effectiveTo: dayBefore(firstPlanned), endReason: 'REPLACED', supersededAt: at }
        : { effectiveTo: null, endReason: null, supersededAt: null },
    );
  }
  return ends;
}
