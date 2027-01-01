import type { HrRequest } from '@/lib/hr/answer-request';
import { addDays, formatDay, mondayOf } from '@/lib/hr/dates';
import { refOf, type PersonRef } from '@/lib/hr/people';
import { someDaysHints, usualShiftHints, type RosterHint } from '@/lib/hr/roster-hints';
import { dayText, usualText } from '@/lib/hr/roster-text';
import type { DayChange, RosterDay, RosterRow, Shift, UsualShift } from '@/lib/hr/roster-types';

/** Giving shifts to one person or many. The website's features/hr/roster/assign-form and AssignDialog. */

/** The server's own limits for one save. The window lets nobody choose more than 200 people. */
const MOST_DAYS = 62;
const MOST_OFFS = 3;
/** The server works through the people one after the other. */
const MANY_MS = 120_000;

export type AssignForm = {
  what: 'usual' | 'days';
  people: PersonRef[];
  /** '' until somebody chooses one: then the one of AssignStart counts. */
  shiftId: string;
  weeklyOffs: number[];
  from: string;
  to: string;
  change: DayChange;
  reason: string;
};
/** What the window opens with. A day can have another shift than the usual one, so each choice has its own. */
export type AssignStart = { form: AssignForm; about: string; shiftFor: Record<AssignForm['what'], string> };

export const WHAT: readonly { value: AssignForm['what']; title: string; body: string }[] = [
  { value: 'usual', title: 'Usual shift, from a day on', body: 'It holds until the next change.' },
  { value: 'days', title: 'Only some days', body: 'The usual shift stays for all other days.' },
];
export const CHANGES: readonly { value: DayChange; label: string }[] = [
  { value: 'SHIFT', label: 'Another shift' },
  { value: 'OFF', label: 'Day off' },
  { value: 'USUAL', label: 'Back to the usual shift' },
];

/** Nobody chosen yet, and the working days of next week. */
export function startEmpty(today: string): AssignStart {
  const from = addDays(mondayOf(today), 7);
  return {
    form: { what: 'usual', people: [], shiftId: '', weeklyOffs: [0], from, to: addDays(from, 5), change: 'SHIFT', reason: '' },
    about: 'For one person or many',
    shiftFor: { usual: '', days: '' },
  };
}

const personOf = ({ employeeId, name, employeeCode }: RosterRow): PersonRef => refOf({ id: employeeId, name, employeeCode });
/** The usual shift that holds on a day of today or later. What was usual before, the roster does not say. */
const usualOn = ({ usual, coming }: RosterRow, day: string): UsualShift | null => coming.filter(({ from }) => from <= day).at(-1) ?? usual;

export function startUsual(row: RosterRow, today: string): AssignStart {
  const { form } = startEmpty(today);
  const usual = usualOn(row, form.from);
  const shiftId = usual?.shift.id ?? '';
  return {
    form: { ...form, people: [personOf(row)], ...(usual && { weeklyOffs: usual.weeklyOffs }) },
    about: `${row.name}. ${row.usual ? `Now ${usualText(row.usual)}` : 'No usual shift now'}`,
    shiftFor: { usual: shiftId, days: shiftId },
  };
}

/** Filled in with what the day has now. A holiday and a day without a shift are opened to give one. */
export function startDay(row: RosterRow, day: RosterDay, today: string): AssignStart {
  const { form } = startEmpty(today);
  const usual = usualOn(row, day.date);
  const shiftId = usual?.shift.id ?? '';
  return {
    form: { ...form, what: 'days', people: [personOf(row)], from: day.date, to: day.date, change: day.kind === 'OFF' ? 'OFF' : 'SHIFT', ...(usual && { weeklyOffs: usual.weeklyOffs }) },
    about: `${row.name}, ${formatDay(day.date)}: ${dayText(day)}`,
    shiftFor: { usual: shiftId, days: day.shift?.id ?? shiftId },
  };
}

export const givesShift = ({ what, change }: Pick<AssignForm, 'what' | 'change'>) => what === 'usual' || change === 'SHIFT';

/** What is wrong with the days, by field. Which days are too old or too far ahead is left to the server. */
export function dateProblems({ what, from, to }: Pick<AssignForm, 'what' | 'from' | 'to'>): Record<string, string> {
  const first: Record<string, string> = from ? {} : { from: 'Choose the first day.' };
  if (what === 'usual') return first;
  if (!to) return { ...first, to: 'Choose the last day.' };
  if (!from) return first;
  if (to < from) return { to: 'Choose a day on or after the first day.' };
  return to >= addDays(from, MOST_DAYS) ? { to: `Choose at most ${MOST_DAYS} days at a time.` } : {};
}

/** `people` has the name of the window, and the server calls it `employeeIds`. */
export function assignProblems(form: AssignForm, { hasShift, needsReason }: { hasShift: boolean; needsReason: boolean }): Record<string, string> {
  return {
    ...dateProblems(form),
    ...(form.people.length === 0 && { people: 'Choose at least one person.' }),
    ...(givesShift(form) && !hasShift && { shiftId: 'Choose a shift.' }),
    ...(form.what === 'usual' && form.weeklyOffs.length > MOST_OFFS && { weeklyOffs: 'Choose at most three days.' }),
    ...(needsReason && !form.reason.trim() && { reason: 'Write why. Days that are over change.' }),
  };
}

/** What the change would break of the limits of a week, for at least one of the people. `known`: what the page has loaded about them. */
export function assignHints(form: AssignForm, { shift, shifts, known, today }: { shift: Shift | undefined; shifts: readonly Shift[]; known: readonly (RosterRow | undefined)[]; today: string }): RosterHint[] {
  const { what, change, weeklyOffs, from, to } = form;
  if (what === 'usual') return usualShiftHints(shift, weeklyOffs, from > today ? from : today);
  if (change !== 'SHIFT' || !shift || Object.keys(dateProblems(form)).length > 0) return [];
  const weeks: RosterDay[][] = known.length > 0 ? known.map((row) => row?.days ?? []) : [[]];
  return [...new Set(weeks.flatMap((around) => someDaysHints({ shift, from, to, around, shifts })))];
}

/** The same twice gives the same: a second usual shift from a day takes the place of the first, and so does a day. */
export function assignRequest({ what, people, weeklyOffs, from, to, change, reason }: AssignForm, { shiftId, needsReason }: { shiftId: string; needsReason: boolean }): HrRequest {
  const body = { employeeIds: people.map(({ id }) => id), from, ...(needsReason && { reason: reason.trim() }) };
  return what === 'usual'
    ? { path: '/roster/usual', body: { ...body, shiftId, weeklyOffs }, isOne: true, timeoutMs: MANY_MS }
    : { path: '/roster/days', body: { ...body, to, change, ...(change === 'SHIFT' && { shiftId }) }, isOne: true, timeoutMs: MANY_MS };
}
export const takeBackUsualRequest = ({ id }: Pick<UsualShift, 'id'>): HrRequest => ({ method: 'DELETE', path: `/roster/usual/${encodeURIComponent(id)}`, isOne: true });
