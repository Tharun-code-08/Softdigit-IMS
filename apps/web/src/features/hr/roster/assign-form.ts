import type { EmployeeRef } from '@/hooks/use-employees';
import type { DayChange, RosterDay, RosterRow } from '@/hooks/use-roster';
import { addDays, formatDay, mondayOf } from '../data/dates';
import { FIRST_PAYROLL_YEAR, yearProblem } from '../employees/typed-inputs';
import { dayText, usualText } from './roster-text';

/** The server's own limits for one save. */
const MOST_PEOPLE = 200;
const MOST_DAYS = 62;
const MOST_OFFS = 3;

export type AssignForm = {
  what: 'usual' | 'days';
  people: EmployeeRef[];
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

/** Nobody chosen yet, and the working days of next week. */
export function startEmpty(today: string): AssignStart {
  const from = addDays(mondayOf(today), 7);
  return {
    form: { what: 'usual', people: [], shiftId: '', weeklyOffs: [0], from, to: addDays(from, 5), change: 'SHIFT', reason: '' },
    about: 'For one person or many',
    shiftFor: { usual: '', days: '' },
  };
}

const personOf = (row: RosterRow): EmployeeRef => ({ id: row.employeeId, name: row.name, employeeCode: row.employeeCode });
/** The usual shift that holds on a day of today or later. What was usual before, the roster does not say. */
const usualOn = (row: RosterRow, day: string) => row.coming.filter(({ from }) => from <= day).at(-1) ?? row.usual;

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

export const givesShift = (form: AssignForm) => form.what === 'usual' || form.change === 'SHIFT';

/** The fields of the window as it stands, by the names the server has for them. */
export const fieldsOf = (form: AssignForm) => ['employeeIds', 'from', 'reason', ...(givesShift(form) ? ['shiftId'] : []), ...(form.what === 'usual' ? ['weeklyOffs'] : ['to', 'change'])];

const dayProblem = (day: string, missing: string) => (day ? yearProblem(day, FIRST_PAYROLL_YEAR) : missing);

/** What is wrong with the days, by field. Which days are too old or too far ahead is left to the server. */
export function dateProblems({ what, from, to }: AssignForm): Record<string, string> {
  const first = dayProblem(from, 'Choose the first day.');
  if (what === 'usual') return first ? { from: first } : {};
  const last = dayProblem(to, 'Choose the last day.');
  if (first || last) return { ...(first && { from: first }), ...(last && { to: last }) };
  if (to < from) return { to: 'Choose a day on or after the first day.' };
  return to >= addDays(from, MOST_DAYS) ? { to: `Choose at most ${MOST_DAYS} days at a time.` } : {};
}

export function assignProblems(form: AssignForm, { hasShift, needsReason }: { hasShift: boolean; needsReason: boolean }): Record<string, string> {
  const problems = dateProblems(form);
  if (form.people.length === 0) problems.employeeIds = 'Choose at least one person.';
  if (form.people.length > MOST_PEOPLE) problems.employeeIds = `Choose at most ${MOST_PEOPLE} people at a time.`;
  if (givesShift(form) && !hasShift) problems.shiftId = 'Choose a shift.';
  if (form.what === 'usual' && form.weeklyOffs.length > MOST_OFFS) problems.weeklyOffs = 'Choose at most three days.';
  if (needsReason && !form.reason.trim()) problems.reason = 'Write why. Days that are over change.';
  return problems;
}
