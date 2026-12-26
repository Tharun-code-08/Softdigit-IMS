import { holidayOn, type RosterHoliday } from '../../hr-setup/roster-day';
import { dayBefore } from '../pay-lines';

/**
 * The day on which the pay of a month is due: the chosen day of the next month, or the working day before it when that is a Sunday or a
 * holiday of the shop. So it can lie in the month itself. No database here. `shopId`: the default shop of Pay setup.
 */
export function payDue(month: Date, payDay: number, holidays: readonly RosterHoliday[], shopId: string | null): Date {
  let day = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, payDay));
  while (day.getUTCDay() === 0 || holidayOn(holidays, shopId, day)) day = dayBefore(day);
  return day;
}
