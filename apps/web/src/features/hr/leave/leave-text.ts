import type { LeaveCredit, LeaveKind, LeaveLine, LeaveRules, LeaveType, LeaveVersion } from '@/hooks/use-leave';
import type { Decider, LeaveCount, LeaveDetail, LeavePart, LeaveStatus, LeaveStep, NotCounted, RecordAs } from '@/hooks/use-leave-requests';
import { addDays, formatDate, formatRange, monthName } from '../data/dates';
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
/** What ends a year stands on its last day, and comes over on the first day of the next one. */
export const lineText = ({ kind, day }: LeaveLine) => (kind === 'CARRIED_OVER' && !day.endsWith('-01') ? 'Into the next leave year' : LINE[kind]);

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

/** For somebody in HR who is not the Owner. */
export const OWN_LEAVE = 'You can plan your own leave only from tomorrow on. The days up to today are for the Owner.';
export const REASON_HELP = 'Required. Write it so that the person may read it.';

export const PARTS: { value: LeavePart; label: string }[] = [{ value: 'WHOLE', label: 'The whole day' }, { value: 'FIRST', label: 'The first half' }, { value: 'SECOND', label: 'The second half' }];
/** "Casual leave", "Leave, first half" */
export const withPart = (text: string, part: LeavePart) => (part === 'WHOLE' ? text : `${text}, ${part === 'FIRST' ? 'first' : 'second'} half`);

/** "24 to 31 Dec 2026", "28 Dec 2026 to 5 Jan 2027", "4 Jan 2027, first half" */
export function periodText({ from, to, part }: { from: string; to: string; part?: LeavePart }) {
  const [first, last] = [from, to].map((day) => day.slice(0, 4));
  return withPart(first === last ? `${formatRange(from, to)} ${last}` : `${formatDate(from)} to ${formatDate(to)}`, part ?? 'WHOLE');
}

/** "4 to 6 Jan 2027, 9 Jan 2027": days one after the other as one period. */
export function datesText(dates: readonly string[]) {
  const periods: { from: string; to: string }[] = [];
  for (const day of [...dates].sort()) {
    const last = periods.at(-1);
    if (last && addDays(last.to, 1) === day) last.to = day;
    else periods.push({ from: day, to: day });
  }
  return periods.map(periodText).join(', ');
}

type Taken = Pick<LeaveCount, 'days' | 'unpaidDays'>;
/** "6 days, 1.5 unpaid" */
export const takenText = ({ days, unpaidDays }: Taken) => `${daysText(days)}${!unpaidDays ? '' : unpaidDays === days ? ', unpaid' : `, ${unpaidDays} unpaid`}`;

/** The days that can still be taken out. `ownFrom`: of the own leave only later ones than this day; null for everybody else. */
export const openDays = ({ halves, firstOpenDay }: Pick<LeaveDetail, 'halves' | 'firstOpenDay'>, ownFrom: string | null) =>
  [...new Set(halves.map(({ date }) => date))].filter((date) => date >= firstOpenDay && (ownFrom === null || date > ownFrom));

const MOST_NAMED = 10;
/** "25 Dec (Christmas), 27 Dec (day off)". Of long leave only how many. */
export function notCountedText(days: readonly NotCounted[]) {
  if (days.length > MOST_NAMED) return `${days.length} days off and holidays`;
  return days.map(({ date, why, name }) => `${formatRange(date, date)} (${why === 'OFF' ? 'day off' : name ?? 'holiday'})`).join(', ');
}

/** What a leave would take: "6 days, 1.5 of them unpaid. Casual leave: 4.5 now, 0 after. 2027: 12 now, 9 after. Not counted: 25 Dec (Christmas)." */
export function countText({ days, unpaidDays, balance, nextYear, notCounted }: LeaveCount, { type, from, yearStart }: { type: string; from: string; yearStart: number }) {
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
/** "The last working day is 31 Dec 2026" */
export const noticeText = (until: string) => `In the notice period. The last working day is ${formatDate(until)}.`;

const STEP: Record<string, string> = {
  SENT: 'Asked for', COUNTED: 'Reached the server', FILED: 'Sent for the person', APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled by the person',
  RECORDED: 'Recorded', CHANGED: 'Changed', RECOUNTED: 'Counted again', CANCELLED_BY: 'Cancelled',
};
const HAS_IT: Record<Decider['as'], string> = { MANAGER: 'Another manager has it', HR: 'HR has it', OWNER: 'The Owner has it' };
/** "Approved in place of Ravi", "No answer for 2 days: HR has it now" */
export function stepText({ kind, as, days, inPlaceOf }: LeaveStep) {
  if (kind === 'MOVED') return `${days === null ? '' : `No answer for ${daysText(days)}: `}${as ? HAS_IT[as] : 'Somebody else has it'} now`;
  return `${STEP[kind] ?? 'Changed'}${inPlaceOf ? ` in place of ${inPlaceOf}` : ''}`;
}
const BY_THE_PERSON = new Set(['SENT', 'CANCELLED']);
const BY_ITSELF = new Set(['COUNTED', 'MOVED', 'RECOUNTED']);
/** Who did it. `person`: the name of whoever the leave is for. */
export function stepBy({ kind, by, as }: LeaveStep, person: string) {
  if (by) return as ? deciderText({ as, name: by, designation: null }) : by;
  return BY_THE_PERSON.has(kind) ? person : BY_ITSELF.has(kind) ? 'By the system' : 'A former user';
}

/** For the middle of a sentence. */
export const STATUS_WORD: Record<LeaveStatus, string> = { WAITING: 'waiting', APPROVED: 'approved', REJECTED: 'rejected', CANCELLED: 'cancelled' };
export const RECORD_AS: { value: RecordAs; label: string }[] = [{ value: 'RECORDED', label: 'It counts at once' }, { value: 'FILED', label: 'It goes to whoever decides' }];

/** A number as people type it; null when it is none. */
export const numberOf = (typed: string) => (/^\d*\.?\d+$/.test(typed.trim()) ? Number(typed) : null);
/** What a line can hold: up to 365, with at most two decimals. */
export const isDays = (days: number | null): days is number => days !== null && days <= 365 && Math.round(days * 100) / 100 === days;
