import type { HrChoiceMadeBy, HrExtraPart, HrHolidayChoice } from '@prisma/client';
import type { HrChange } from '../employees/hr-history';
import { groupBy } from '../payroll/run-staff';
import type { ExtraView } from './extra-days';
import { foundOn, newestOf } from './extra-time';
import { whyNoOtherDay } from './holiday-work';
import { NOT_AN_OPEN_DAY } from './typed-times';

/** Why extra time is not confirmed or a choice not entered, and what the history says about it. No database here. */
export const ALREADY_CONFIRMED = 'Somebody has confirmed this already.';
const SOMETHING_ELSE = 'This day waits for something else. Settle that first.';
const NO_EXTRA_TIME = 'There is no extra time now. Load the page again.';
const NO_HOLIDAY_WORK = 'Nobody worked on a holiday on this day.';
const CHOSEN_ALREADY = 'A choice is entered already. Take it back first.';

export type ConfirmItem = { date: string; part: HrExtraPart; found: number; minutes: number; reason: string | null };
export type ChoiceItem = { date: string; choice: HrHolidayChoice; otherDay: string | null; madeBy: HrChoiceMadeBy };

/** `undecided`: the caller has seen that nobody had confirmed it yet. */
export function confirmProblem(view: ExtraView, { date, part, found }: ConfirmItem, undecided: boolean): string | null {
  if (!view.days.get(date)?.isOpen) return NOT_AN_OPEN_DAY;
  const now = foundOn(view, date, part);
  if (now === null) return SOMETHING_ELSE;
  if (now !== found) return now ? `The extra time is ${inHours(now)} now. Load the page again.` : NO_EXTRA_TIME;
  return undecided && newestOf(view.facts.confirmations, date, part)?.found === found ? ALREADY_CONFIRMED : null;
}

export function choiceProblem(view: ExtraView, { date, otherDay }: Pick<ChoiceItem, 'date' | 'otherDay'>): string | null {
  const seen = view.days.get(date);
  if (!seen?.isOpen) return NOT_AN_OPEN_DAY;
  // Also when the work was rejected since: the old choice has to go first.
  if (view.choices.has(date)) return CHOSEN_ALREADY;
  if (!seen.isSettled) return SOMETHING_ELSE;
  if (!seen.isHolidayWork) return NO_HOLIDAY_WORK;
  return otherDay && whyNoOtherDay(view, date, otherDay);
}

/** 1 h 30 min */
export function inHours(minutes: number): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours ? `${hours} h` : '', rest ? `${rest} min` : ''].filter(Boolean).join(' ');
}

/** One line of the history for each reason. `before`: the confirmation that counted until now. */
export function confirmedEntries(done: { item: ConfirmItem; before: { minutes: number } | null }[]): { reason: string | undefined; changes: HrChange[] }[] {
  return [...groupBy(done, ({ item }) => item.reason ?? '')].map(([reason, items]) => ({
    reason: reason || undefined,
    changes: items.flatMap(({ item: { date, part, found, minutes }, before }) => [
      became('date', date), became('part', part), became('found', String(found)), { field: 'minutes', from: before && String(before.minutes), to: String(minutes) },
    ]),
  }));
}

export const choiceChanges = ({ date, choice, madeBy, otherDay }: ChoiceItem): HrChange[] =>
  [became('date', date), became('choice', choice), became('madeBy', madeBy), ...(otherDay ? [became('otherDay', otherDay)] : [])];

export const takenBackChanges = ({ date, choice, otherDay, keepsDayOff }: Omit<ChoiceItem, 'madeBy'> & { keepsDayOff: boolean }): HrChange[] => [
  became('date', date), { field: 'choice', from: choice, to: null }, ...(otherDay ? [{ field: 'otherDay', from: otherDay, to: null }] : []), ...(keepsDayOff ? [became('dayOff', 'KEPT')] : []),
];

/** Whether a line of the history about changed roster days, "2027-01-13" or "2027-01-13 to 2027-01-15", is about this day too. */
export function changedDay(changes: HrChange[], date: string): boolean {
  const [first, last = first] = (changes.find(({ field }) => field === 'days')?.to ?? '').split(' to ');
  return first <= date && date <= last;
}

const became = (field: string, to: string): HrChange => ({ field, from: null, to });
