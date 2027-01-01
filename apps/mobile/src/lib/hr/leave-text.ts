import { addDays, formatDate, formatRange, monthName } from '@/lib/hr/dates';
import { EMPLOYMENT_TYPES } from '@/lib/hr/employee-status';
import { labelOf } from '@/lib/hr/job-text';
import type { Away, Decider, LeaveCount, LeaveDetail, LeaveLine, LeaveListed, LeavePart, LeavePeriod, LeaveStatus, LeaveStep, LeaveType, NotCounted, RecordAs, SeenDays } from '@/lib/hr/leave-types';
import type { StatusName } from '@/lib/hr/status-words';

/** The words for leave: what of the website's features/hr/leave/leave-text this app needs so far. leave-words.test.ts holds them to it. */

export const LEAVE_KINDS = [
  { value: 'EARNED', label: 'Earned leave' },
  { value: 'SICK', label: 'Sick leave' },
  { value: 'CASUAL', label: 'Casual leave' },
  { value: 'DAY_OFF_OWED', label: 'Day off that is owed' },
  { value: 'MATERNITY', label: 'Maternity leave' },
  { value: 'UNPAID', label: 'Leave without pay' },
  { value: 'OTHER', label: 'Other' },
] as const;
export const CREDITS = [{ value: 'YEARLY', label: 'Yearly' }, { value: 'MONTHLY', label: 'Monthly' }, { value: 'NONE', label: 'By hand' }] as const;
export const JOINING = [{ value: 'ALL', label: 'All days of the year' }, { value: 'MONTHS_LEFT', label: 'A share for the months that are left' }] as const;
export const forWhomText = (types: readonly string[]) => (types.length ? types.map((type) => labelOf(EMPLOYMENT_TYPES, type)).join(', ') : 'Everybody');

const LINE: Record<LeaveLine['kind'], string> = {
  OPENING: 'Opening balance', CREDIT: 'Given', TAKEN: 'Taken', RETURNED: 'Given back', ADJUSTED: 'Changed by hand', CARRIED_OVER: 'From last year', LAPSED: 'Lapsed', PAID_OUT: 'Paid out',
};
/** What ends a year stands on its last day, and comes over on the first day of the next one. */
export const lineText = ({ kind, day }: Pick<LeaveLine, 'kind' | 'day'>): string => (kind === 'CARRIED_OVER' && !day.endsWith('-01') ? 'Into the next leave year' : LINE[kind] ?? 'Changed');

/** "1 day", "0.5 days" */
export const daysText = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;
/** "+2", "-0.5" */
export const signed = (days: number) => (days > 0 ? `+${days}` : String(days));

/** "2027", and "April 2027 to March 2028" when the leave year starts in April. */
export const yearText = (year: number, yearStart: number) => (yearStart === 1 ? String(year) : `${monthName(yearStart)} ${year} to ${monthName(yearStart - 1)} ${year + 1}`);

/** What the opening balance of somebody is. */
export function openingText(who: string, from: string, yearStart: number): string {
  const isFirstDay = Number(from.slice(5, 7)) === yearStart;
  return `What ${who} has left at the start of ${formatDate(from)}, before the days given on that day.${isFirstDay ? ` Without the days of ${yearText(Number(from.slice(0, 4)), yearStart)}.` : ''}`;
}
export const beforeStartText = (from: string) => `Leave starts on ${formatDate(from)}. The numbers are those of that day.`;

export const PARTS: { value: LeavePart; label: string }[] = [{ value: 'WHOLE', label: 'The whole day' }, { value: 'FIRST', label: 'The first half' }, { value: 'SECOND', label: 'The second half' }];
/** "Casual leave", "Leave, first half" */
export const withPart = (text: string, part: LeavePart) => (part === 'WHOLE' ? text : `${text}, ${part === 'FIRST' ? 'first' : 'second'} half`);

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

/** The days that can still be taken out. `ownFrom`: of the own leave only later ones than this day; null for everybody else. */
export const openDays = ({ halves, firstOpenDay }: Pick<LeaveDetail, 'halves' | 'firstOpenDay'>, ownFrom: string | null): string[] =>
  [...new Set(halves.map(({ date }) => date))].filter((date) => date >= firstOpenDay && (ownFrom === null || date > ownFrom));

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
export const LEAVE_STATUS: Record<LeaveStatus, StatusName> = { WAITING: 'waiting', APPROVED: 'approved', REJECTED: 'rejected', CANCELLED: 'cancelled' };

/** What a line of the list says beside the dates and the type. */
export const listedDays = (row: Pick<LeaveListed, 'status' | 'days' | 'unpaidDays'>) => (row.status === 'CANCELLED' ? null : takenText(row));
export const listedBy = ({ by, waitingFor }: Pick<LeaveListed, 'by' | 'waitingFor'>) => (waitingFor ? `Waits for ${deciderText(waitingFor)}` : by ?? 'A former user');

const WHY: Record<Away['why'], string> = { LEAVE: 'Leave', HOLIDAY: 'Holiday', OFF: 'Day off' };
/** "Leave, first half" */
export const awayText = ({ why, part }: Pick<Away, 'why' | 'part'>) => withPart(WHY[why], part);

/** For somebody in HR who is not the Owner. */
export const OWN_LEAVE = 'You can plan your own leave only from tomorrow on. The days up to today are for the Owner.';
export const REASON_HELP = 'Required. Write it so that the person may read it.';
export const RECORD_AS: { value: RecordAs; label: string }[] = [{ value: 'RECORDED', label: 'It counts at once' }, { value: 'FILED', label: 'It goes to whoever decides' }];

/** Only a single day can be half, and only of a type that has half days on it. */
export function mayBeHalf({ from, to }: Pick<LeavePeriod, 'from' | 'to'>, type: LeaveType | undefined): boolean {
  if (from !== to || !type) return false;
  const rules = type.versions.find(({ validFrom }) => !validFrom || validFrom <= from) ?? type.versions.at(-1);
  return rules?.halfDays === true;
}

const STEP: Record<string, string> = {
  SENT: 'Asked for', COUNTED: 'Reached the server', FILED: 'Sent for the person', APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled by the person',
  RECORDED: 'Recorded', CHANGED: 'Changed', RECOUNTED: 'Counted again', CANCELLED_BY: 'Cancelled',
};
const HAS_IT: Record<Decider['as'], string> = { MANAGER: 'Another manager has it', HR: 'HR has it', OWNER: 'The Owner has it' };
/** "Approved in place of Ravi", "No answer for 2 days: HR has it now" */
export function stepText({ kind, as, days, inPlaceOf }: LeaveStep): string {
  if (kind === 'MOVED') return `${days === null ? '' : `No answer for ${daysText(days)}: `}${as ? HAS_IT[as] : 'Somebody else has it'} now`;
  return `${STEP[kind] ?? 'Changed'}${inPlaceOf ? ` in place of ${inPlaceOf}` : ''}`;
}
const BY_THE_PERSON = new Set(['SENT', 'CANCELLED']);
const BY_ITSELF = new Set(['COUNTED', 'MOVED', 'RECOUNTED']);
/** Who did it. `person`: the name of whoever the leave is for. */
export function stepBy({ kind, by, as }: Pick<LeaveStep, 'kind' | 'by' | 'as'>, person: string): string {
  if (by) return as ? deciderText({ as, name: by, designation: null }) : by;
  return BY_THE_PERSON.has(kind) ? person : BY_ITSELF.has(kind) ? 'By the system' : 'A former user';
}

/** Each day that counts, and whether it is paid: "Paid", "Second half, unpaid", "First half paid, second half unpaid". */
export function leaveDays({ halves }: Pick<LeaveDetail, 'halves'>): { date: string; text: string }[] {
  return [...new Set(halves.map(({ date }) => date))].map((date) => {
    const paid = (half: 'FIRST' | 'SECOND') => {
      const one = halves.find((each) => each.date === date && each.half === half);
      return one && (one.paid ? 'paid' : 'unpaid');
    };
    const [first, second] = [paid('FIRST'), paid('SECOND')];
    if (!first || !second) return { date, text: `${first ? 'First' : 'Second'} half, ${first ?? second}` };
    return { date, text: first === second ? first.charAt(0).toUpperCase() + first.slice(1) : `First half ${first}, second half ${second}` };
  });
}

/** A number as people type it; null when it is none. */
export const numberOf = (typed: string): number | null => (/^\d*\.?\d+$/.test(typed.trim()) ? Number(typed) : null);
/** What a line can hold: up to 365, with at most two decimals. */
export const isDays = (days: number | null): days is number => days !== null && days <= 365 && Math.round(days * 100) / 100 === days;
