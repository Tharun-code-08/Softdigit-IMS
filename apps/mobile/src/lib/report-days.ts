/** Which days a report is about: the choices of the website with its words, or any dates. Pure, tested in report-days.test.ts. */
import { rangeText } from '@/lib/day-range';
import { addDays, addMonths } from '@/lib/kit/dates';

export const DAYS_KINDS = ['today', 'yesterday', 'last-7-days', 'last-30-days', 'last-90-days', 'this-month', 'last-month'] as const;
export type DaysKind = (typeof DAYS_KINDS)[number];
export type Days = { from: string; to: string };

export const DAYS_WORDS: Readonly<Record<DaysKind, string>> = {
  today: 'Today', yesterday: 'Yesterday', 'last-7-days': 'Last 7 days', 'last-30-days': 'Last 30 days', 'last-90-days': 'Last 90 days', 'this-month': 'This month', 'last-month': 'Last month',
};

/** `today`: the day of the company. Today counts as one of the last days. */
export function daysOf(kind: DaysKind, today: string): Days {
  const month = today.slice(0, 7);
  switch (kind) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'last-7-days':
      return { from: addDays(today, -6), to: today };
    case 'last-30-days':
      return { from: addDays(today, -29), to: today };
    case 'last-90-days':
      return { from: addDays(today, -89), to: today };
    case 'this-month':
      return { from: `${month}-01`, to: today };
    case 'last-month':
      return { from: `${addMonths(month, -1)}-01`, to: addDays(`${month}-01`, -1) };
  }
}

/** The server adds up no more days at once. */
export const MOST_DAYS = 366;

export type AskedDays = { days?: DaysKind; from?: string; to?: string };
/** `kind`: null for dates that were picked. `isCut`: there were more of them than can be added up, and the latest stand here. */
export type ShownDays = Days & { kind: DaysKind | null; isCut: boolean };

/** What the address of a report asks for. Dates go before one of the choices. One that is open to a side goes to today, or as far back as can be added up. */
export function shownDays({ days, from, to }: AskedDays, start: DaysKind, today: string): ShownDays {
  if (!from && !to) {
    const kind = days ?? start;
    return { kind, ...daysOf(kind, today), isCut: false };
  }
  const ends = [from ?? '', to ?? (from && from > today ? from : today)].sort();
  const earliest = addDays(ends[1], 1 - MOST_DAYS);
  const isCut = ends[0] < earliest;
  return { kind: null, from: isCut ? earliest : ends[0], to: ends[1], isCut };
}

/** "Last 30 days", or "3 Jan 2027 to 9 Jan 2027". */
export const shownDaysText = ({ kind, from, to }: Pick<ShownDays, 'kind' | 'from' | 'to'>): string => (kind ? DAYS_WORDS[kind] : (rangeText({ from, to }) ?? ''));

/** The same inside a sentence, after "was sold": "in the last 30 days", "today", "from 3 Jan 2027 to 9 Jan 2027". */
export function inThoseDays({ kind, from, to }: Pick<ShownDays, 'kind' | 'from' | 'to'>): string {
  if (kind === null) return from === to ? `on ${rangeText({ from, to })}` : `from ${rangeText({ from, to })}`;
  const words = DAYS_WORDS[kind].toLowerCase();
  return kind.startsWith('last-') && kind !== 'last-month' ? `in the ${words}` : words;
}
