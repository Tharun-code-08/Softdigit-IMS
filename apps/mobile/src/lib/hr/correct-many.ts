import type { HrRequest } from '@/lib/hr/answer-request';
import type { Change, DayRef, ResultLine } from '@/lib/hr/attendance-types';
import { formatDay } from '@/lib/hr/dates';
import { monthDayText } from '@/lib/hr/day-text';
import { daysText } from '@/lib/hr/leave-text';
import { people } from '@/lib/hr/payroll-format';
import { NOT_DONE } from '@/lib/hr/save-problem';

/** The same times or the same result for many days. The website's features/hr/attendance/CorrectDialog and ResultLines. */

/** The server takes no more in one go. */
export const MOST_DAYS = 200;
/** The server works through the people one after the other. */
const MANY_MS = 120_000;

export const KINDS: { value: Change['kind']; title: string; body: string }[] = [
  { value: 'RESULT', title: 'Change the result', body: 'What the day counts as. The times stay as they are.' },
  { value: 'TIMES', title: 'Enter times', body: 'The same check-in, check-out or both for every chosen day.' },
];

/**
 * Without `saving` the server only says what each day would be. `lines`: that answer, one for each day in the same order. What
 * it says under `seen` goes back with the day: when the day is another one by then, it is not changed.
 */
export const correctManyRequest = (days: readonly DayRef[], change: Change, saving?: { lines: readonly ResultLine[]; reason: string }): HrRequest => ({
  path: '/attendance/corrections',
  timeoutMs: MANY_MS,
  ...(saving
    ? { body: { days: days.map(({ employeeId, date }, index) => ({ employeeId, date, seen: saving.lines[index]?.seen })), change, reason: saving.reason, preview: false } }
    : { body: { days: days.map(({ employeeId, date }) => ({ employeeId, date })), change, preview: true }, preview: true as const }),
});

/** "12 days of 3 people" */
export const aboutDays = (days: readonly DayRef[]): string => `${daysText(days.length)} of ${people(new Set(days.map(({ employeeId }) => employeeId)).size)}`;
export const tooManyText = `Choose at most ${MOST_DAYS} days at a time.`;

const isOk = ({ ok }: ResultLine) => ok;
export const countOk = (lines: readonly ResultLine[]) => lines.filter(isOk).length;

/** What the server says the change would do. `rest`: for when some of the days stay as they are. */
export function previewWords(lines: readonly ResultLine[]): { title: string; rest: string | null } {
  const possible = countOk(lines);
  return { title: `This changes ${possible} of ${daysText(lines.length)}`, rest: possible < lines.length ? 'The other days stay as they are. The list says why.' : null };
}
export const saveLabel = (lines: readonly ResultLine[] | null): string => {
  const possible = lines ? countOk(lines) : 0;
  return possible > 0 ? `Save for ${daysText(possible)}` : 'See what changes';
};

/** What became of it, when not every day was changed. */
export function savedWords(lines: readonly ResultLine[]): { title: string; notChanged: string; refused: ResultLine[] } {
  const done = countOk(lines);
  return { title: done > 0 ? `Saved for ${done} of ${daysText(lines.length)}` : 'Nothing was changed', notChanged: `Not changed: ${daysText(lines.length - done)}`, refused: lines.filter((line) => !line.ok) };
}

export const lineTitle = ({ name, date }: Pick<ResultLine, 'name' | 'date'>): string => [name, date && formatDay(date)].filter(Boolean).join(', ');
/** What a day is now and what it would be, or why it stays as it is. */
export function lineWords({ ok, before, after, problem }: ResultLine): { facts: string[]; problem: string | null } {
  if (ok && before && after) return { facts: [`Now: ${monthDayText(before)}`, `Then: ${monthDayText(after)}`], problem: null };
  return { facts: [], problem: problem ?? NOT_DONE };
}
