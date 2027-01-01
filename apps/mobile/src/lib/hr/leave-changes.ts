import { formatDate, formatDay } from '@/lib/hr/dates';
import { whyFixed } from '@/lib/hr/day-panel';
import { openDays, OWN_LEAVE, periodText, withPart } from '@/lib/hr/leave-text';
import type { LeaveDetail, LeavePeriod } from '@/lib/hr/leave-types';
import { timesText } from '@/lib/hr/permission-text';
import type { PermissionDetail } from '@/lib/hr/permission-types';

/** What can change of an approved leave or permission, and the words of the windows that do it. The website's leave/LeaveDrawer, leave/ChangeLeaveDialogs and permission/PermissionDialogs. */

export const WRITE_WHY = 'Write why.';

export const CHANGE_WORDS = {
  DATES: { title: 'New dates', save: 'Save the new dates', done: 'Leave changed' },
  TAKE_OUT: {
    title: 'Take days out', save: 'Take them out', none: 'Choose at least one day.',
    follows: 'Choose the days that are not leave. Paid ones go back to the balance.',
    all: 'These are all days, so the leave is cancelled',
  },
  CANCEL: {
    title: 'Cancel this leave?', save: 'Cancel the leave', done: 'Leave cancelled',
    follows: 'None of its days is leave any more, and paid days go back to the balance. The leave stays in the list as cancelled.',
  },
  TIMES: { title: 'New times', save: 'Save the new times', done: 'Permission changed' },
  CANCEL_PERMISSION: {
    title: 'Cancel this permission?', save: 'Cancel permission', done: 'Permission cancelled',
    follows: 'Then the day is worked out again without it. Another one of the month that was unpaid can be paid then.',
  },
} as const;
/** The first of two steps: nothing is saved before it was on screen what it takes. */
export const SEE_FIRST = 'See what it takes';

export const aboutLeave = ({ name, type, from, to, part }: Pick<LeaveDetail, 'name' | 'type' | 'from' | 'to' | 'part'>) => `${name}. ${type.name}, ${periodText({ from, to, part })}`;
export const aboutPermission = ({ person, date, from, to }: Pick<PermissionDetail, 'date' | 'from' | 'to'> & { person: { name: string } }) => `${person.name}, ${timesText({ date, from, to })}`;

/** What cannot change of an approved leave, and why. The rest can, so it also stands beside the buttons. */
export function whyLeaveIsFixed({ status, canChange, from, firstOpenDay }: Pick<LeaveDetail, 'status' | 'canChange' | 'from' | 'firstOpenDay'>, isOwn: boolean): string | null {
  if (status !== 'APPROVED') return null;
  if (!canChange || isOwn) return OWN_LEAVE;
  return from < firstOpenDay ? beforeText(firstOpenDay) : null;
}
export function whyPermissionIsFixed({ status, canChange, date, firstOpenDay }: Pick<PermissionDetail, 'status' | 'canChange' | 'date' | 'firstOpenDay'>, today: string): string | null {
  if (status !== 'APPROVED' || canChange) return null;
  return date < firstOpenDay ? beforeText(firstOpenDay) : whyFixed(date, today);
}
const beforeText = (firstOpenDay: string) => `Days before ${formatDate(firstOpenDay)} can no longer change.`;

type Halves = Pick<LeaveDetail, 'halves' | 'firstOpenDay'>;
/** The days that count, each with the half of it when it is only one. */
function daysOf({ halves }: Halves): { date: string; text: string }[] {
  return [...new Set(halves.map(({ date }) => date))].map((date) => {
    const of = halves.filter((half) => half.date === date);
    return { date, text: withPart(formatDay(date), of.length > 1 ? 'WHOLE' : of[0].half) };
  });
}
/** The days to choose from, and how many the leave has in all. */
export function daysToTakeOut(leave: Halves, ownFrom: string | null): { days: { date: string; text: string }[]; all: number } {
  const all = daysOf(leave);
  const open = openDays(leave, ownFrom);
  return { days: all.filter(({ date }) => open.includes(date)), all: all.length };
}
/** The only day of a leave goes with the leave. */
export const hasSingleDays = (leave: Halves, ownFrom: string | null): boolean => {
  const { days, all } = daysToTakeOut(leave, ownFrom);
  return all > 1 && days.length > 0;
};

/**
 * Another first day. A single day stays one, unless its last day is one that is stored (`keepsLast`), and a last day that
 * somebody chose only moves when it would come before the first one.
 */
export function withFirstDay({ from, to }: Pick<LeavePeriod, 'from' | 'to'>, first: string, keepsLast: boolean): Pick<LeavePeriod, 'from' | 'to'> {
  const isSingle = from === to && !keepsLast;
  return { from: first, to: isSingle || to < first ? first : to };
}
/** The server takes no later day. */
export const oneYearAfter = (today: string) => `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
