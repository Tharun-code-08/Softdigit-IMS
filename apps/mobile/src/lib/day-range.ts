import { formatDate } from '@/lib/kit/dates';

/** The days a list is narrowed to, as YYYY-MM-DD. Left out: open to that side. Tested in day-range.test.ts. */
export type DayRange = { from?: string; to?: string };

/** "From 1 Jan 2027", or undefined while every day is shown. */
export function rangeText({ from, to }: DayRange): string | undefined {
  if (from && to) return from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`;
  if (from) return `From ${formatDate(from)}`;
  return to ? `Until ${formatDate(to)}` : undefined;
}
/** Only a link can bring days that stand the wrong way round. */
export const isBackwards = ({ from, to }: DayRange): boolean => Boolean(from && to && from > to);
