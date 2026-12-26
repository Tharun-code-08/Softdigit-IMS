import { formatDay, parseDay } from '../payroll/pay-lines';
import { daysIn, latest, type Choice, type ExtraView, type Period, type SeenDay } from './extra-days';
import { addDays } from './person-days';

/** Work on a paid holiday: the person gets double pay, or another day off near it. No database here. */
export const HOLIDAY_CHOICES = ['DOUBLE_PAY', 'OTHER_DAY'] as const;
export const CHOICE_MAKERS = ['PERSON', 'NONE_MADE'] as const;
export const CHOICE_PROBLEMS = ['NO_WORK', 'OTHER_DAY'] as const;
/** So many days before or after the holiday the other day can be. */
const MOST_DAYS_AWAY = 3;
const AWAY = Array.from({ length: 2 * MOST_DAYS_AWAY + 1 }, (_, n) => n - MOST_DAYS_AWAY).filter((days) => days !== 0);

export type HolidayWork = {
  date: string;
  /** Null when the day is no holiday any more and a choice still stands. */
  holiday: string | null;
  workedMinutes: number;
  /** Something is chosen for this work. Without it a choice that is taken back leaves nothing to choose. */
  counts: boolean;
  choice: (Omit<Choice, 'date' | 'at' | 'hadShift'> & { at: string }) | null;
  /** Why a choice that stands waits again. NO_WORK: nobody worked on a holiday any more. OTHER_DAY: that day was worked, or is no day off in exchange any more. */
  problem: (typeof CHOICE_PROBLEMS)[number] | null;
  waits: boolean;
  /** The days that can be chosen now, none while a choice stands. */
  otherDays: string[];
};

/** `since`: when there was something to choose, or something was wrong with the choice. */
export function holidayWorkOf(view: ExtraView, period: Period): { work: HolidayWork; since: Date }[] {
  return daysIn(view, period).flatMap((seen) => {
    const { holiday, worked: workedMinutes, countsAsHoliday: counts, day: { date } } = seen;
    const standing = view.choices.get(date) ?? null;
    if (!standing && !seen.isHolidayWork) return [];
    const problem = standing && problemOf(view, seen, standing);
    const other = problem === 'OTHER_DAY' ? view.days.get(standing!.otherDay!) : undefined;
    const work: HolidayWork = {
      date, holiday, workedMinutes, counts, problem,
      choice: standing && toldChoice(standing),
      waits: seen.isOpen && (!standing || problem !== null),
      otherDays: standing || !seen.isOpen ? [] : daysAround(date).filter((day) => !whyNoOtherDay(view, date, day)),
    };
    return [{ work, since: latest([seen.heard, standing?.at, other?.heard]) }];
  });
}

const toldChoice = ({ id, choice, otherDay, madeBy, by, at }: Choice) => ({ id, choice, otherDay, madeBy, by, at: at.toISOString() });
const daysAround = (date: string): string[] => AWAY.map((days) => formatDay(addDays(parseDay(date), days)));

/** Double pay without work asks for nothing: it counts again once the work does. */
function problemOf({ days, facts }: ExtraView, seen: SeenDay, { otherDay, hadShift }: Choice): HolidayWork['problem'] {
  if (!otherDay) return null;
  if (seen.isSettled && !seen.isHolidayWork) return 'NO_WORK';
  const other = days.get(otherDay);
  if (!other) return null;
  // A holiday or a weekly day off that came onto the day later: it would be free anyway, and the person has nothing in exchange.
  const isFreeAnyway = other.holiday !== null || (!hadShift && facts.planned(otherDay).kind !== 'SHIFT');
  return other.day.kind !== 'OFF' || isFreeAnyway || (other.isSettled && other.worked > 0) ? 'OTHER_DAY' : null;
}

/** Why a day cannot be free instead of the holiday; null when it can. It can still be to come. */
export function whyNoOtherDay({ days, choices, facts, clock }: ExtraView, date: string, otherDay: string): string | null {
  if (!daysAround(date).includes(otherDay)) return 'Choose another day off at most 3 days before or after the holiday.';
  if (otherDay < clock.firstDay) return 'The other day is before the first day of last month. Choose a later one.';
  if (choices.has(otherDay) || [...choices.values()].some((one) => one.otherDay === otherDay)) return 'The other day belongs to another choice already.';
  const { day, holiday = null } = days.get(otherDay) ?? {};
  if (holiday !== null) return 'The other day is a holiday. Choose a day on which this person would work.';
  if (day?.kind !== 'SHIFT') return 'There is no shift on the other day. Choose a day on which this person would work.';
  if (facts.asked.has(otherDay)) return 'This person has asked for a correction of the other day. Decide the request first.';
  if (day.punches.some(({ state }) => state !== 'REJECTED')) return 'This person came on the other day. Choose a day on which they did not work.';
  if (day.corrected || day.kept) return 'HR has entered something for the other day. Choose another one.';
  if (day.leave) return 'This person has leave on the other day. Choose another day, or take the leave back first.';
  return null;
}
