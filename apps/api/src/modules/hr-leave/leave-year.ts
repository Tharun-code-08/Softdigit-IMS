import { fiscalYearOf } from '../../common/utils/business-date';
import { dayAfter } from '../payroll/pay-lines';

/** Twelve months from the month that the company has chosen, called by the year in which they begin: from April on, 2027 is 1 April 2027 to 31 March 2028. */
export type LeaveYear = { year: number; from: Date; to: Date };

export function leaveYearOf(day: Date, startMonth: number): LeaveYear {
  const { startYear, start, end } = fiscalYearOf({ year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() }, startMonth);
  return { year: startYear, from: start, to: end };
}

/** From the leave year of the first day to that of the last one. */
export function leaveYears(first: Date, last: Date, startMonth: number): LeaveYear[] {
  const years = [leaveYearOf(first, startMonth)];
  while (years.at(-1)!.to < last) years.push(leaveYearOf(dayAfter(years.at(-1)!.to), startMonth));
  return years;
}

/** 0 in its first month, 11 in its last one. */
export const monthsInto = (day: Date, { from }: LeaveYear): number => (day.getUTCFullYear() - from.getUTCFullYear()) * 12 + day.getUTCMonth() - from.getUTCMonth();
