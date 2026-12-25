import type { DayLeave } from '@/hooks/use-attendance';
import type { LeaveCredit, LeaveKind, LeaveLine, LeaveRules, LeaveType, LeaveVersion } from '@/hooks/use-leave';
import type { LeaveCount, LeavePart, LeaveStatus, LeaveStep, NotCounted } from '@/hooks/use-leave-requests';
import { formatDate, formatRange, monthName } from '../data/dates';
import { EMPLOYMENT_TYPES } from '../employees/employee-status';
import { labelOf } from '../job/job-text';

export const LEAVE_KINDS: { value: LeaveKind; label: string }[] = [
  { value: 'EARNED', label: 'Earned leave' },
  { value: 'SICK', label: 'Sick leave' },
  { value: 'CASUAL', label: 'Casual leave' },
  { value: 'DAY_OFF_OWED', label: 'Day off that is owed' },
  { value: 'MATERNITY', label: 'Maternity leave' },
  { value: 'UNPAID', label: 'Leave without pay' },
  { value: 'OTHER', label: 'Other' },
];
export const CREDITS: { value: LeaveCredit; label: string }[] = [{ value: 'YEARLY', label: 'Yearly' }, { value: 'MONTHLY', label: 'Monthly' }, { value: 'NONE', label: 'By hand' }];
export const JOINING: { value: LeaveRules['joining']; label: string }[] = [{ value: 'ALL', label: 'All days of the year' }, { value: 'MONTHS_LEFT', label: 'A share for the months that are left' }];
const LINE: Record<LeaveLine['kind'], string> = {
  OPENING: 'Opening balance', CREDIT: 'Given', TAKEN: 'Taken', RETURNED: 'Given back', ADJUSTED: 'Changed by hand', CARRIED_OVER: 'From last year', LAPSED: 'Lapsed', PAID_OUT: 'Paid out',
};
export const lineText = ({ kind }: LeaveLine) => LINE[kind];

/** Days of the others are not counted. */
export const hasBalance = (kind: LeaveKind) => kind !== 'MATERNITY' && kind !== 'UNPAID';
/** The law gives these to everybody. */
export const isByLaw = (kind: LeaveKind) => kind === 'EARNED' || kind === 'SICK' || kind === 'CASUAL';

/** "1 day", "0.5 days" */
export const daysText = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;
/** "+2", "-0.5" */
export const signed = (days: number) => (days > 0 ? `+${days}` : String(days));
export const LATER_THAN_LAW = 'By the month these days can come later than the law gives them.';

export const comingOf = ({ versions }: LeaveType) => versions.filter(({ state }) => state === 'COMING').reverse();
/** The rules of today; of a type that starts later its first ones. */
export const currentOf = (type: LeaveType): LeaveVersion => type.versions.find(({ state }) => state === 'CURRENT') ?? comingOf(type)[0];
/** The rules that hold on a day. */
export const rulesOn = ({ versions }: LeaveType, day: string): LeaveVersion => versions.find(({ validFrom }) => !validFrom || validFrom <= day) ?? versions[versions.length - 1];

export const afterText = (months: number) => (months ? `after ${months} ${months === 1 ? 'month' : 'months'}` : 'from the first day on');
/** "Yearly, after 12 months" */
export const givenText = ({ credit, afterMonths }: LeaveRules) => `${labelOf(CREDITS, credit)}${afterMonths ? `, ${afterText(afterMonths)}` : ''}`;
export const carryText = ({ carryOver }: LeaveRules) => (carryOver === null ? 'No limit' : carryOver ? `Up to ${daysText(carryOver)}` : 'Nothing');
export const forWhomText = (types: readonly string[]) => (types.length ? types.map((type) => labelOf(EMPLOYMENT_TYPES, type)).join(', ') : 'Everybody');

const inWords = (rules: LeaveRules) => [
  rules.credit === 'NONE' ? '' : `${daysText(rules.days)} a year`,
  givenText(rules),
  `who joins during the year: ${labelOf(JOINING, rules.joining).toLowerCase()}`,
  `carried over: ${carryText(rules).toLowerCase()}`,
  rules.halfDays ? 'half days' : 'no half days',
  `for: ${forWhomText(rules.forWhom).toLowerCase()}`,
  rules.onlyHr ? 'only HR records it' : 'people can ask for it',
];
/** What becomes different: "15 days a year, no half days". */
export function changeText(rules: LeaveRules, before: LeaveRules) {
  const old = inWords(before);
  return inWords(rules).filter((text, at) => text && text !== old[at]).join(', ') || 'the same rules';
}

/** "2027", and "April 2027 to March 2028" when the leave year starts in April. */
export const yearText = (year: number, yearStart: number) => (yearStart === 1 ? String(year) : `${monthName(yearStart)} ${year} to ${monthName(yearStart - 1)} ${year + 1}`);

/** What the opening balance of somebody is. `who`: "each person", or a name. */
export function openingText(who: string, from: string, yearStart: number) {
  const isFirstDay = Number(from.slice(5, 7)) === yearStart;
  return `What ${who} has left at the start of ${formatDate(from)}, before the days given on that day.${isFirstDay ? ` Without the days of ${yearText(Number(from.slice(0, 4)), yearStart)}.` : ''}`;
}
export const beforeStartText = (from: string) => `Leave starts on ${formatDate(from)}. The numbers are those of that day.`;

/** A number as people type it; null when it is none. */
export const numberOf = (typed: string) => (/^\d*\.?\d+$/.test(typed.trim()) ? Number(typed) : null);
/** What a line can hold: up to 365, with at most two decimals. */
export const isDays = (days: number | null): days is number => days !== null && days <= 365 && Math.round(days * 100) / 100 === days;

export const PARTS: { value: LeavePart; label: string }[] = [{ value: 'WHOLE', label: 'The whole day' }, { value: 'FIRST', label: 'The first half' }, { value: 'SECOND', label: 'The second half' }];
const HALF: Record<LeavePart, string> = { WHOLE: '', FIRST: ', first half', SECOND: ', second half' };
/** "Leave, first half" */
export const withHalf = (text: string, part: LeavePart) => text + HALF[part];
/** "Casual leave, unpaid" */
export const leaveName = ({ type, paid }: Pick<DayLeave, 'type' | 'paid'>) => type.name + (paid ? '' : ', unpaid');
type Dates = { from: string; to: string; part: LeavePart };
/** "24 to 31 Dec 2026", "28 Dec 2026 to 3 Jan 2027", "4 Jan 2027, first half" */
export function datesText({ from, to, part }: Dates) {
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${formatDate(from)} to ${formatDate(to)}`;
  return withHalf(`${formatRange(from, to)} ${to.slice(0, 4)}`, part);
}
/** "6 days, 1.5 unpaid" */
export const takesText = ({ days, unpaidDays }: { days: number; unpaidDays: number }) =>
  daysText(days) + (unpaidDays ? (unpaidDays === days ? ', unpaid' : `, ${unpaidDays} unpaid`) : '');

/** The leave year that a day lies in. */
const yearOf = (day: string, yearStart: number) => Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < yearStart ? 1 : 0);
/** "25 Dec (Christmas), 27 Dec (day off)" */
export const notCountedText = (days: readonly NotCounted[]) => days.map(({ date, why, name }) => `${formatRange(date, date)} (${why === 'OFF' ? 'day off' : name ?? 'holiday'})`).join(', ');
/**
 * What a leave takes: "6 days, 1.5 of them unpaid. Casual leave: 4.5 now, 0 after. 2027: 12 now, 9 after. Not counted: 25 Dec
 * (Christmas)." `first`: the first day that the balance is about.
 */
export function countText({ days, unpaidDays, balance, nextYear, notCounted }: LeaveCount, { typeName, first, yearStart }: { typeName: string; first: string; yearStart: number }) {
  const both = (name: string, { now, after }: { now: number; after: number }) => `${name}: ${now} now, ${after} after.`;
  return [
    `${daysText(days)}${unpaidDays ? (unpaidDays === days ? ', all unpaid' : `, ${unpaidDays} of them unpaid`) : ''}.`,
    balance && both(typeName, balance),
    nextYear && both(yearText(yearOf(first, yearStart) + 1, yearStart), nextYear),
    notCounted.length > 0 && `Not counted: ${notCountedText(notCounted)}.`,
  ].filter(Boolean).join(' ');
}

export const LEAVE_STATUS = { APPROVED: 'approved', CANCELLED: 'cancelled' } as const satisfies Record<LeaveStatus, string>;
const STEP: Record<string, string> = { RECORDED: 'Recorded', CHANGED: 'Changed', RECOUNTED: 'Counted again', CANCELLED: 'Cancelled' };
export const stepText = ({ kind }: LeaveStep) => STEP[kind] ?? 'Changed';
/** The person may read what HR writes about their leave. */
export const REASON_HELP = 'Required. Write it so that the person may read it.';
export const OWN_DAYS = 'You can plan your own leave only from tomorrow on. The days up to today are for the Owner.';
