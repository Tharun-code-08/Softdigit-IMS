import { addDays, formatDate, formatRange, monthName } from '@/lib/hr/dates';
import type { Decider, LeaveCount, LeavePart, LeaveStatus, NotCounted, SeenDays } from '@/lib/hr/leave-types';

/** The words for leave: what of the website's features/hr/leave/leave-text the approvals need. */

/** "1 day", "0.5 days" */
export const daysText = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;

/** "2027", and "April 2027 to March 2028" when the leave year starts in April. */
const yearText = (year: number, yearStart: number) => (yearStart === 1 ? String(year) : `${monthName(yearStart)} ${year} to ${monthName(yearStart - 1)} ${year + 1}`);

const withPart = (text: string, part: LeavePart) => (part === 'WHOLE' ? text : `${text}, ${part === 'FIRST' ? 'first' : 'second'} half`);

/** "24 to 31 Dec 2026", "28 Dec 2026 to 5 Jan 2027", "4 Jan 2027, first half" */
export function periodText({ from, to, part }: { from: string; to: string; part?: LeavePart }): string {
  const [first, last] = [from, to].map((day) => day.slice(0, 4));
  return withPart(first === last ? `${formatRange(from, to)} ${last}` : `${formatDate(from)} to ${formatDate(to)}`, part ?? 'WHOLE');
}

/** "4 to 6 Jan 2027, 9 Jan 2027": days one after the other as one period. */
export function datesText(dates: readonly string[]): string {
  const periods: { from: string; to: string }[] = [];
  for (const day of [...dates].sort()) {
    const last = periods.at(-1);
    if (last && addDays(last.to, 1) === day) last.to = day;
    else periods.push({ from: day, to: day });
  }
  return periods.map(periodText).join(', ');
}

/** "6 days, 1.5 unpaid" */
export const takenText = ({ days, unpaidDays }: SeenDays) => `${daysText(days)}${!unpaidDays ? '' : unpaidDays === days ? ', unpaid' : `, ${unpaidDays} unpaid`}`;

const MOST_NAMED = 10;
/** "25 Dec (Christmas), 27 Dec (day off)". Of long leave only how many. */
export function notCountedText(days: readonly NotCounted[]): string {
  if (days.length > MOST_NAMED) return `${days.length} days off and holidays`;
  return days.map(({ date, why, name }) => `${formatRange(date, date)} (${why === 'OFF' ? 'day off' : name ?? 'holiday'})`).join(', ');
}

/** What a leave would take: "6 days, 1.5 of them unpaid. Casual leave: 4.5 now, 0 after. 2027: 12 now, 9 after. Not counted: 25 Dec (Christmas)." */
export function countText({ days, unpaidDays, balance, nextYear, notCounted }: LeaveCount, { type, from, yearStart }: { type: string; from: string; yearStart: number }): string {
  const year = Number(from.slice(0, 4)) - (Number(from.slice(5, 7)) < yearStart ? 1 : 0);
  const unpaid = unpaidDays && (unpaidDays === days ? 'all unpaid' : `${unpaidDays} of them unpaid`);
  return [
    `${[daysText(days), unpaid].filter(Boolean).join(', ')}.`,
    balance && `${type}: ${balance.now} now, ${balance.after} after.`,
    nextYear && `${yearText(year + 1, yearStart)}: ${nextYear.now} now, ${nextYear.after} after.`,
    notCounted.length > 0 && `Not counted: ${notCountedText(notCounted)}.`,
  ].filter(Boolean).join(' ');
}

const AS: Record<Decider['as'], string> = { MANAGER: 'manager', HR: 'HR', OWNER: 'Owner' };
/** "Meena Iyer, manager" */
export const deciderText = ({ as, name }: Decider) => `${name ?? 'A former user'}, ${AS[as]}`;

export const noticeText = (until: string) => `In the notice period. The last working day is ${formatDate(until)}.`;

/** For the middle of a sentence. */
export const STATUS_WORD: Record<LeaveStatus, string> = { WAITING: 'waiting', APPROVED: 'approved', REJECTED: 'rejected', CANCELLED: 'cancelled' };
