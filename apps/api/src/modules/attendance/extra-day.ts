import { isExemptOn, weekOf, workedInWeek, type ExtraView, type Period } from './extra-days';
import { timesOf, type ExtraTime } from './extra-time';
import { holidayWorkOf, type HolidayWork } from './holiday-work';

/** Extra time and work on a holiday of one day, for the panel of that day. No database here. */
export type DayExtra = {
  canDecide: boolean;
  exempt: boolean;
  week: Period & { workedMinutes: number };
  times: ExtraTime[];
  holidayWork: HolidayWork | null;
};

/** `isTheirs`: it is the record of the person who asks. */
export function dayExtra(view: ExtraView, date: string, isTheirs: boolean): DayExtra {
  const day = { from: date, to: date };
  return {
    canDecide: !!view.days.get(date)?.isOpen && !isTheirs,
    exempt: isExemptOn(view.facts, date),
    week: { ...weekOf(date), workedMinutes: workedInWeek(view, date) },
    times: timesOf(view, day).map(({ extra }) => extra),
    holidayWork: holidayWorkOf(view, day)[0]?.work ?? null,
  };
}
