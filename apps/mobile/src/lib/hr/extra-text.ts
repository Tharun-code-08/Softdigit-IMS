import type { HrApproval } from '@/lib/hr/approval-line';
import type { ExtraPart, ExtraWarning, HolidayWork } from '@/lib/hr/attendance-types';
import { companyToday } from '@/lib/hr/clock';
import { addDays, formatDay, formatRange, weekdayOf } from '@/lib/hr/dates';
import { lengthText } from '@/lib/hr/day-text';
import { SOMETHING_NEW } from '@/lib/hr/status-words';

/** The words for extra time and for work on a holiday: what of the website's features/hr/extra/extra-text a line needs. */

const WARNING: Record<ExtraWarning, string> = {
  DAY_TOO_LONG: 'More than 10 h 30 min of work on this day.',
  WEEK_TOO_LONG: 'More than 57 h of work in this week.',
  UNDER_18: 'Under 18 on this day, and should not work extra time.',
};
/** Somebody has to act on a choice that does not fit any more. */
const PROBLEM: Record<NonNullable<HolidayWork['problem']>, string> = {
  NO_WORK: 'No work on a holiday counts for this day any more. Take the choice back, or keep the free day.',
  OTHER_DAY: 'The other day was worked, or is no day off for this holiday any more. Take the choice back, then choose again.',
};
const NO_OTHER_DAY = 'No day within 3 days before or after can be given off.';

/** "extra time of the week" */
export const partText = (part: ExtraPart) => `extra time of the ${part === 'DAY' ? 'day' : 'week'}`;
const asHeading = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** From Sunday to Saturday. */
const weekOf = (date: string) => {
  const from = addDays(date, -weekdayOf(date));
  return { from, to: addDays(from, 6) };
};

/** "Worked in the week, 10 to 16 Jan: 52 h", and "so far" while the week goes on. */
function weekText(date: string, workedMinutes: number): string {
  const { from, to } = weekOf(date);
  return `Worked in the week, ${formatRange(from, to)}: ${lengthText(workedMinutes)}${to >= companyToday() ? ' so far' : ''}`;
}

/** "Double pay", "Other day off: Sun 17 Jan 2027" */
const choiceText = ({ choice, otherDay }: NonNullable<HolidayWork['choice']>) =>
  choice === 'DOUBLE_PAY' ? 'Double pay' : `Other day off${otherDay ? `: ${formatDay(otherDay)}` : ''}`;

/** What HR has to know to decide, or null for a line about something else. */
export function extraDetails({ extra, holidayWork, day }: HrApproval): string[] | null {
  if (extra) {
    return [
      `${asHeading(partText(extra.part))}: ${lengthText(extra.found)}`,
      extra.part === 'DAY' && day ? `Worked on this day: ${lengthText(day.workedMinutes)}` : '',
      weekText(extra.date, extra.weekMinutes),
      ...extra.warnings.map((warning) => `Warning: ${WARNING[warning] ?? SOMETHING_NEW}`),
    ].filter(Boolean);
  }
  if (!holidayWork) return null;
  const { holiday, workedMinutes, choice, problem, otherDays } = holidayWork;
  return [
    `${holiday ?? 'No holiday any more'}, ${workedMinutes > 0 ? `worked ${lengthText(workedMinutes)}` : 'no work counts'}`,
    choice ? choiceText(choice) : 'Nobody has entered a choice yet: double pay, or another day off.',
    problem ? PROBLEM[problem] ?? SOMETHING_NEW : '',
    !choice && otherDays.length === 0 ? NO_OTHER_DAY : '',
  ].filter(Boolean);
}
