import type { Approval, Decided } from '@/hooks/use-hr-approvals';
import type { DayExtra, ExtraPart, ExtraTime, ExtraWarning, HolidayWork, MadeBy } from '@/hooks/use-hr-extra';
import { lengthText } from '../attendance/day-text';
import { addDays, formatDate, formatDay, formatRange, weekdayOf } from '../data/dates';
import { firstOpenDay } from '../job/job-text';
import { companyToday } from '../payroll/payroll-format';

/** Every word for extra time and for work on a holiday. */

export const WARNING: Record<ExtraWarning, string> = {
  DAY_TOO_LONG: 'More than 10 h 30 min of work on this day.',
  WEEK_TOO_LONG: 'More than 57 h of work in this week.',
  UNDER_18: 'Under 18 on this day, and should not work extra time.',
};

/** Somebody has to act on a choice that does not fit any more. */
export const PROBLEM: Record<NonNullable<HolidayWork['problem']>, string> = {
  NO_WORK: 'No work on a holiday counts for this day any more. Take the choice back, or keep the free day.',
  OTHER_DAY: 'The other day is not free any more. Take the choice back, then choose again.',
};

/** The first day with extra time to confirm. The server has the same day in `modules/attendance/extra-days.ts`. */
export const EXTRA_FROM = '2027-01-01';
export const BEFORE_EXTRA = `Extra time is confirmed here from ${formatDate(EXTRA_FROM)} on.`;

/** The holiday can still be open while the day given for it, up to three days earlier, is not. The roster of that day stays then. */
export const isOtherDayTooOld = (otherDay: string | null) => otherDay !== null && otherDay < firstOpenDay(companyToday());
/** Without a choice nobody would be asked again. */
export const isNothingLeft = ({ holiday, workedMinutes, problem }: HolidayWork) => problem === 'NO_WORK' || holiday === null || workedMinutes === 0;

export const PAY_NOTE = 'Payroll does not take this over yet. Enter the pay there yourself.';
export const NO_OTHER_DAY = 'No day within 3 days before or after can be given off.';

/** "extra time of the week" */
export const partText = (part: ExtraPart) => `extra time of the ${part === 'DAY' ? 'day' : 'week'}`;
const asHeading = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Extra time of the day: 2 h" */
export const foundText = ({ part, found }: Pick<ExtraTime, 'part' | 'found'>) => `${asHeading(partText(part))}: ${lengthText(found)}`;

/** "2 h", and "1 h of 2 h" when it is less than what was found. */
export const confirmedText = (minutes: number, found: number) => (minutes === found ? lengthText(found) : `${lengthText(minutes)} of ${lengthText(found)}`);

/** "Worked in the week, 10 to 16 Jan: 52 h", and "so far" while the week goes on. */
export const weekText = ({ from, to, workedMinutes }: DayExtra['week']) =>
  `Worked in the week, ${formatRange(from, to)}: ${lengthText(workedMinutes)}${to >= companyToday() ? ' so far' : ''}`;

/** "Pongal, worked 10 h" */
export const holidayText = ({ holiday, workedMinutes }: Pick<HolidayWork, 'holiday' | 'workedMinutes'>) =>
  [holiday ?? 'No holiday any more', workedMinutes > 0 ? `worked ${lengthText(workedMinutes)}` : 'no work counts'].join(', ');

export const madeByText = (madeBy: MadeBy) => (madeBy === 'PERSON' ? 'Chosen by the person' : 'The person did not choose');

/** "Double pay", "Other day off: Sun 17 Jan 2027" */
export const choiceText = ({ choice, otherDay }: Pick<NonNullable<HolidayWork['choice']>, 'choice' | 'otherDay'>) =>
  choice === 'DOUBLE_PAY' ? 'Double pay' : `Other day off${otherDay ? `: ${formatDay(otherDay)}` : ''}`;

/** From Sunday to Saturday. */
const weekOf = (date: string) => { const from = addDays(date, -weekdayOf(date)); return { from, to: addDays(from, 6) }; };

/** What HR has to know to decide, or null for a line about something else. */
export function extraDetails({ extra, holidayWork, day }: Approval): string[] | null {
  if (extra) {
    return [
      foundText(extra),
      extra.part === 'DAY' && day ? `Worked on this day: ${lengthText(day.workedMinutes)}` : '',
      weekText({ ...weekOf(extra.date), workedMinutes: extra.weekMinutes }),
      ...extra.warnings.map((warning) => `Warning: ${WARNING[warning]}`),
    ].filter(Boolean);
  }
  if (!holidayWork) return null;
  const { choice, problem, otherDays } = holidayWork;
  return [
    holidayText(holidayWork),
    choice ? choiceText(choice) : 'Nobody has entered a choice yet: double pay, or another day off.',
    problem ? PROBLEM[problem] : '',
    !choice && otherDays.length === 0 ? NO_OTHER_DAY : '',
  ].filter(Boolean);
}

/** What was decided, or null for a line about something else. The badge beside it says which choice it was. */
export function extraDecided({ extra, holidayWork, comment }: Decided): string[] | null {
  if (extra) return [`${asHeading(partText(extra.part))}: ${confirmedText(extra.minutes, extra.found)} confirmed`, ...(comment ? [`“${comment}”`] : [])];
  if (!holidayWork) return null;
  return [...(holidayWork.otherDay ? [`Day off: ${formatDay(holidayWork.otherDay)}`] : []), madeByText(holidayWork.madeBy)];
}
