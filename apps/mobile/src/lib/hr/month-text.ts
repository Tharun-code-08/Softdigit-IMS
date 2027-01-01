import type { Href } from 'expo-router';
import { toCsv, type CsvColumn } from '@/lib/csv';
import type { ExportFile } from '@/lib/hr/approvals-export';
import type { HandResult } from '@/lib/hr/attendance-types';
import { stampText } from '@/lib/hr/clock';
import { addDays, addMonths, formatMonth } from '@/lib/hr/dates';
import { handText, lengthText } from '@/lib/hr/day-text';
import { dayPage, leavePage, permissionPage } from '@/lib/hr/hr-pages';
import { daysText } from '@/lib/hr/leave-text';
import { OPEN_KINDS, type ClosedPerson, type ClosingMonth, type OpenKind, type OpenLine, type OpenLinesPage, type PaidChange, type PaidDay, type PayDay } from '@/lib/hr/month-types';
import { people as peopleText } from '@/lib/hr/payroll-format';
import type { StatusName } from '@/lib/hr/status-words';

/** What closing a month says. The website's features/hr/months. */

export const OPEN_KIND: Record<OpenKind, { many: string; one: string }> = {
  REQUEST: { many: 'Requests', one: 'A request waits for an answer' },
  CHECK_IN: { many: 'Check-ins', one: 'A check-in has to be looked at' },
  NEW_PHONE: { many: 'New phones', one: 'A new phone waits, and has checked in' },
  CHECK_OUT: { many: 'Check-outs', one: 'The end of the work is not confirmed' },
  DAY: { many: 'Days', one: 'The day is not settled' },
  EXTRA_TIME: { many: 'Extra time', one: 'Extra time is not confirmed' },
  HOLIDAY_WORK: { many: 'Work on holidays', one: 'Nothing is chosen for work on a holiday' },
};
export const ABOUT = { CORRECTION: 'A request for a correction waits', LEAVE: 'A request for leave waits', PERMISSION: 'A request for permission waits' } as const;
/** A newer server can send a kind that this build has no words for. */
export const openText = ({ code, about }: Pick<OpenLine, 'code' | 'about'>): string => (about ? ABOUT[about] : OPEN_KIND[code]?.one ?? 'Something is open');

/** Where it is settled. Null for a new phone: it stands with the login of the person. */
export function settlePage({ code, about, requestId, employeeId, date }: OpenLine): Href | null {
  if (about === 'LEAVE' && requestId) return leavePage(requestId);
  if (about === 'PERMISSION' && requestId) return permissionPage(requestId);
  return code === 'NEW_PHONE' ? null : dayPage({ employeeId, date });
}
/** A person can have several things open on one day. */
export const openLineId = ({ employeeId, date, code, requestId }: OpenLine) => `${employeeId} ${date} ${code} ${requestId}`;

const totalOf = (counts: OpenLinesPage['counts']) => Object.values(counts).reduce((sum, count) => sum + count, 0);
/** The kinds that there are, with how many of each. Empty: nothing is open. */
export function kindChips(counts: OpenLinesPage['counts']): { value: OpenKind | ''; label: string }[] {
  const total = totalOf(counts);
  if (total === 0) return [];
  return [{ value: '', label: `All ${total}` }, ...OPEN_KINDS.flatMap((kind) => (counts[kind] ? [{ value: kind, label: `${OPEN_KIND[kind].many} ${counts[kind]}` }] : []))];
}
/** Nothing is open: of one shop, of a month that goes on, or of all of it. */
export function nothingOpenText(month: string, shopId: string | undefined, today: string): string {
  if (shopId) return 'In this shop. Look at all shops before you close the month.';
  return month >= today.slice(0, 7) ? 'Of the days until today. The rest of the month is still to come.' : 'Every day of the month is settled.';
}

export const MONTH_STATUS: Record<ClosingMonth['status'], StatusName> = { OPEN: 'month-open', LOCKED: 'month-closed', PAID: 'month-paid' };
const STANDS: Record<ClosingMonth['status'], string> = { OPEN: 'open', LOCKED: 'closed', PAID: 'closed and paid' };
export const monthOptions = (months: readonly ClosingMonth[]) => months.map(({ month, status }) => ({ value: month, label: `${formatMonth(month)}: ${STANDS[status]}` }));
/** The one in the address, or the oldest one that is open: it is the next to be closed. */
export const monthToShow = (months: readonly ClosingMonth[], asked: string | undefined): ClosingMonth | undefined =>
  months.find(({ month }) => month === asked) ?? [...months].reverse().find(({ status }) => status === 'OPEN') ?? months[0];

/** "Closed by Meena, 2 Feb 2027, 10:26. 14 people. 1 person closed alone." */
export function closedText({ lockedBy, lockedAt, people, closedAlone }: ClosingMonth): string {
  return [
    lockedAt && `Closed by ${lockedBy ?? 'a former user'}, ${stampText(lockedAt)}.`, people !== null && `${peopleText(people)}.`, closedAlone > 0 && `${peopleText(closedAlone)} closed alone.`,
  ].filter(Boolean).join(' ');
}
export function standsText(month: ClosingMonth): string {
  if (month.status !== 'OPEN') return closedText(month);
  return `Its days can still change.${month.closedAlone > 0 ? ` ${month.closedAlone === 1 ? '1 person was' : `${month.closedAlone} people were`} closed alone.` : ''}`;
}
export const canChangePaidDays = ({ canChangePaidDays: can, status }: Pick<ClosingMonth, 'canChangePaidDays' | 'status'>) => can ?? status === 'PAID';
export type MonthStep = 'LOCK' | 'REOPEN' | 'PAID_DAY';
/** The one thing that can be done with the whole month now, and why there is none. */
export function monthStep(month: ClosingMonth): { step: MonthStep | null; whyNot: string | null } {
  if (month.status === 'OPEN') return { step: month.whyNotLock ? null : 'LOCK', whyNot: month.whyNotLock?.text ?? null };
  return { step: canChangePaidDays(month) ? 'PAID_DAY' : month.whyNotReopen ? null : 'REOPEN', whyNot: month.whyNotReopen?.text ?? null };
}

/** "20 present, 4.5 on leave, 1.5 on unpaid leave, 4 off, 1 on holidays" */
export function daysOfText({ sums: { days } }: Pick<ClosedPerson, 'sums'>): string {
  const parts: [number, string][] = [[days.PRESENT, 'present'], [days.LEAVE, 'on leave'], [days.UNPAID_LEAVE, 'on unpaid leave'], [days.ABSENT, 'absent'], [days.OFF, 'off'], [days.HOLIDAY, 'on holidays']];
  return parts.filter(([count]) => count > 0).map(([count, what]) => `${count} ${what}`).join(', ') || 'No days';
}
export const leaveLeftText = ({ leave }: Pick<ClosedPerson, 'leave'>) => leave.map(({ shortName, left }) => `${shortName} ${left}`).join(', ');
/** The columns of the website, in their order. */
export const closedFacts = (row: ClosedPerson): { label: string; value: string }[] => [
  { label: 'Employee number', value: row.employeeCode },
  { label: 'Shop', value: row.shop?.name ?? 'No shop' },
  { label: 'Extra time', value: row.sums.extra ? lengthText(row.sums.extra) : '—' },
  { label: 'Leave left', value: leaveLeftText(row) || '—' },
  ...(row.closedAlone ? [{ label: 'Closed', value: 'Alone' }] : []),
];
/** What a day counts as since it was changed, by whom and why. */
export const paidDayText = ({ first, second, reason, by, at }: PaidDay) => `${handText({ first, second })}. “${reason}” ${by ?? 'A former user'}, ${stampText(at)}`;

/** "1 day unpaid, 0.5 days of it absent" */
const unpaidText = ({ unpaidHalves, absentHalves }: PayDay) =>
  (unpaidHalves ? `${daysText(unpaidHalves / 2)} unpaid${absentHalves ? `, ${absentHalves === unpaidHalves ? 'all' : daysText(absentHalves / 2)} of it absent` : ''}` : 'fully paid');
const LATER_RUN = 'A later payroll run pays or takes the difference where the days for the pay come from attendance. Where they are typed, put it right in the payroll.';
export const paidChangeText = ({ before, after }: PaidChange) => `Until now ${unpaidText(before)}, then ${unpaidText(after)}. ${LATER_RUN}`;
export const paidDayAbout = (month: string) => `${formatMonth(month)} is paid, so the closed day itself stays. ${LATER_RUN}`;

/** What half a day can become. SAME: the half stays as it is, also when it is leave. */
export type HalfChoice = HandResult | 'SAME';
export const HALF_CHOICES: { value: HalfChoice; label: string }[] = [{ value: 'SAME', label: 'As it is now' }, { value: 'PRESENT', label: 'Present' }, { value: 'ABSENT', label: 'Absent' }, { value: 'UNPAID_LEAVE', label: 'Unpaid leave' }];
/** How days count that nobody settled. */
export const UNSETTLED_CHOICES = HALF_CHOICES.filter(({ value }) => value !== 'SAME');

export const firstDayOf = (month: string) => `${month}-01`;
export const lastDayOf = (month: string) => addDays(`${addMonths(month, 1)}-01`, -1);

export type PaidDayForm = { person: { id: string } | null; date: string; first: HalfChoice; second: HalfChoice; reason: string };
/** `isSeen`: what it changes was on screen, so the next step saves it. */
export function paidDayProblems({ person, date, first, second, reason }: PaidDayForm, month: string, isSeen: boolean): Record<string, string> {
  return {
    ...(!person && { person: 'Choose one person.' }),
    ...((date < firstDayOf(month) || date > lastDayOf(month)) && { date: `Choose a day of ${formatMonth(month)}.` }),
    ...(first === 'SAME' && second === 'SAME' && { first: 'Choose what changes.' }),
    ...(isSeen && !reason.trim() && { reason: 'Write why.' }),
  };
}

/** Right for both settings. The website's sentence is from before payroll could read the closed days. */
export const DAYS_FOR_PAY = 'Where the days for the pay come from attendance, payroll takes them from the closed month. Where they are typed, type them as before.';
export const MONTH_WORDS = {
  about: 'Settle what is open, then close the month. Nothing changes its days any more, until you open it again.',
  LOCK: {
    open: 'Close the month', label: 'Close the month',
    follows: [
      'Then nothing about its days changes any more: no shifts, holidays, corrections, leave or permission.',
      DAYS_FOR_PAY,
      'Until the month is paid you can open it again, with a reason.',
    ],
  },
  REOPEN: {
    open: 'Open it again', label: 'Open again',
    follows: [
      'Then its days can change again. A pay run that is a draft has to be worked out again after you close the month once more.',
      'Whoever has had a last pay for the month stays closed.',
    ],
  },
  CLOSE_ONE: {
    open: 'Close one person', title: 'Close the days of one person', label: 'Close the days', done: 'The days are closed',
    follows: 'For somebody who leaves: all open days up to the last working day. Also for somebody who was added late, whose months are closed for everybody else. A day without a check-in counts as absent, where one was needed. When nobody can say what a day was, you are asked how it counts.',
  },
  REOPEN_ONE: {
    open: 'Open one person again', title: 'Open the days of one person again', label: 'Open again', done: 'The days are open again',
    follows: 'Everything that was closed for this person alone, as long as it is not paid. Such as when the last working day was a wrong one.',
  },
  PAID_DAY: { title: 'Change a paid day', see: 'See what it changes', save: 'Change the day', done: 'The paid day is changed' },
  TAKE_BACK: { title: 'Take this change back?', label: 'Take it back', done: 'The change is taken back', follows: 'Then the day counts as it did before this change.' },
  unsettled: { label: 'How the days count that nobody settled', hint: 'For the pay of all these days. A single day can be changed later, once its month is paid.' },
} as const;
export const lockTitle = (month: string) => `Close ${formatMonth(month)}?`;
export const lockDone = (month: string) => `${formatMonth(month)} is closed`;
export const reopenTitle = (month: string) => `Open ${formatMonth(month)} again?`;
export const reopenDone = (month: string) => `${formatMonth(month)} is open again`;

const minutes = (value: number) => (value ? lengthText(value) : '');
const PEOPLE_EXPORT: CsvColumn<ClosedPerson>[] = [
  { header: 'Employee number', value: (row) => row.employeeCode }, { header: 'Name', value: (row) => row.name }, { header: 'Shop', value: (row) => row.shop?.name },
  { header: 'Present', value: (row) => row.sums.days.PRESENT }, { header: 'On leave', value: (row) => row.sums.days.LEAVE }, { header: 'Unpaid leave', value: (row) => row.sums.days.UNPAID_LEAVE },
  { header: 'Absent', value: (row) => row.sums.days.ABSENT }, { header: 'Days off', value: (row) => row.sums.days.OFF }, { header: 'Holidays', value: (row) => row.sums.days.HOLIDAY },
  { header: 'Holidays worked for double pay', value: (row) => row.sums.holidaysWorked }, { header: 'Worked', value: (row) => minutes(row.sums.worked) }, { header: 'Extra time confirmed', value: (row) => minutes(row.sums.extra) },
  { header: 'Paid permission', value: (row) => minutes(row.sums.permission) }, { header: 'Unpaid permission', value: (row) => minutes(row.sums.overLimit) }, { header: 'Late and early', value: (row) => minutes(row.sums.missed) },
  { header: 'Leave left', value: leaveLeftText },
];
/** The closed month as a file, with the columns of the website. */
export const monthFile = (month: string, rows: readonly ClosedPerson[]): ExportFile => ({ name: `month-${month}.csv`, content: toCsv(rows, PEOPLE_EXPORT) });
