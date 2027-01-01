import { toCsv, type CsvColumn } from '@/lib/csv';
import type { ExportFile } from '@/lib/hr/approvals-export';
import type { DayRef, MonthDay, MonthRow } from '@/lib/hr/attendance-types';
import { addDays, addMonths, firstOpenDay, weekdayOf } from '@/lib/hr/dates';
import { isWithoutResult, monthDayText, resultOf } from '@/lib/hr/day-text';
import { daysText } from '@/lib/hr/leave-text';
import type { StatusName } from '@/lib/hr/status-words';

/** A month of attendance, day by day. The website's features/hr/attendance/AttendanceMonthPage and MonthTable. A month is YYYY-MM. */

export const MONTH_WORDS = {
  about: 'Results for everyone, day by day. Open a day to see its check-ins.',
  nobodyHere: { title: 'Nobody works here in this month', message: 'Choose another month or another shop.' },
  change: 'Change many days',
  howToChoose: 'Choose days, a date for everybody, or all working days of a person. Days off and holidays only one by one.',
  changeThem: 'Change them',
  stop: 'Stop choosing',
  allWorkingDays: 'All working days',
} as const;

/** The month in an address. One still to come, or none at all, is the month of today. */
export function monthIn(address: string | undefined, today: string): string {
  const thisMonth = today.slice(0, 7);
  return address && address < thisMonth ? address : thisMonth;
}
export const monthDays = (month: string) => ({ first: `${month}-01`, last: addDays(`${addMonths(month, 1)}-01`, -1) });

/** The marks of a day: one, or one for each half when they differ. A late day has the mark of late. */
export function marksOf(day: MonthDay): StatusName[] {
  const results = resultOf(day);
  return day.lateMinutes > 0 && results.length === 1 && results[0] === 'present' ? ['late'] : results;
}
/** Leave shows also on a day that is still to come. */
export const isEmptyDay = (day: MonthDay) => isWithoutResult(day) && !day.leave;
/** The marks that stand in these days, in the order of the first one. */
export const marksIn = (days: readonly MonthDay[]): StatusName[] => [...new Set(days.filter((day) => !isEmptyDay(day)).flatMap(marksOf))];

/** Whole weeks from Monday to Sunday, with null where the month has no day. */
export function weeksOf(days: readonly MonthDay[]): (MonthDay | null)[][] {
  if (days.length === 0) return [];
  const before = (weekdayOf(days[0].date) + 6) % 7;
  const after = (7 - ((before + days.length) % 7)) % 7;
  const cells: (MonthDay | null)[] = [...Array<null>(before).fill(null), ...days, ...Array<null>(after).fill(null)];
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/** "1.5 absent, 2 late", and how much leave there was and how many days HR has to look at, when there is any. */
export function monthText({ absent, late, leave = 0, unpaidLeave = 0, waiting }: Pick<MonthRow, 'absent' | 'late' | 'leave' | 'unpaidLeave' | 'waiting'>): string {
  const more = ([[leave, 'on leave'], [unpaidLeave, 'on unpaid leave'], [waiting, 'to look at']] as const).filter(([count]) => count > 0);
  return [[absent, 'absent'] as const, [late, 'late'] as const, ...more].map(([count, words]) => `${count} ${words}`).join(', ');
}

/** One day of one person, chosen to be changed with others. */
export type ChosenDay = DayRef & { name: string };
export type ChosenDays = ReadonlyMap<string, ChosenDay>;
export const dayKey = ({ employeeId, date }: DayRef) => `${employeeId} ${date}`;

/** Of these days, those on which HR can change something: a day still to come has no result yet. */
export const daysToChoose = ({ employeeId, name }: Pick<MonthRow, 'employeeId' | 'name'>, days: readonly MonthDay[]): ChosenDay[] =>
  days.filter((day) => !isWithoutResult(day)).map(({ date }) => ({ employeeId, name, date }));
/**
 * For many days at once: "Present" on a day off or a holiday means extra work, so HR chooses these days one by one. A holiday
 * stays one for somebody who has a shift on it, and leave has no result by hand.
 */
const withoutFree = (days: readonly MonthDay[]) => days.filter(({ kind, holiday, leave }) => kind !== 'OFF' && kind !== 'HOLIDAY' && !holiday && !leave);
export const workingDays = (row: MonthRow): ChosenDay[] => daysToChoose(row, withoutFree(row.days));
/** One date of everybody. */
export const dateOfAll = (rows: readonly MonthRow[], date: string): ChosenDay[] => rows.flatMap((row) => daysToChoose(row, withoutFree(row.days.filter((day) => day.date === date))));

/** Chooses all of them, or none when all are chosen already. */
export function toggleDays(chosen: ChosenDays, days: readonly ChosenDay[]): ChosenDays {
  const next = new Map(chosen);
  const hasAll = days.every((day) => next.has(dayKey(day)));
  for (const day of days) {
    if (hasAll) next.delete(dayKey(day));
    else next.set(dayKey(day), day);
  }
  return next;
}
export const withoutDays = (chosen: ChosenDays, done: readonly DayRef[]): ChosenDays => {
  const keys = new Set(done.map(dayKey));
  return new Map([...chosen].filter(([key]) => !keys.has(key)));
};
/** How many days of this person are chosen: a row that is folded does not show them. */
export const chosenOf = ({ employeeId, days }: MonthRow, chosen: ChosenDays): number => days.filter(({ date }) => chosen.has(dayKey({ employeeId, date }))).length;
export const chosenText = (count: number): string => (count > 0 ? `${daysText(count)} chosen` : MONTH_WORDS.howToChoose);

/** How a month stands where the company closes its months. `notClosed`: who has days in a closed one that are not closed, such as somebody who was added late. */
export type ClosingMonth = { month: string; status: 'OPEN' | 'LOCKED' | 'PAID'; notClosed: string | null };
/** The server takes changes back to the first day of last month, and where months are closed in every one that is still open. */
export const mayChooseDays = ({ month, today, closing }: { month: string; today: string; closing: ClosingMonth | undefined }): boolean =>
  closing?.status === 'OPEN' || ((!closing || Boolean(closing.notClosed)) && month >= addMonths(today.slice(0, 7), -1));
/** The first of these days: that of last month, or of an older month that still waits to be closed. `months`: none where nobody closes them. */
export const firstDayToChange = (today: string, months: readonly Pick<ClosingMonth, 'month' | 'status'>[] = []): string =>
  months.reduce((first, { month, status }) => (status === 'OPEN' && `${month}-01` < first ? `${month}-01` : first), firstOpenDay(today));

const LEAVE_COLUMNS: CsvColumn<MonthRow>[] = [{ header: 'On leave', value: (row) => row.leave }, { header: 'Unpaid leave', value: (row) => row.unpaidLeave }];
/** `hasLeave`: the company has leave here. */
export function monthFile(rows: readonly MonthRow[], month: string, hasLeave: boolean): ExportFile {
  const count = Number(monthDays(month).last.slice(8));
  const columns: CsvColumn<MonthRow>[] = [
    { header: 'Employee number', value: (row) => row.employeeCode },
    { header: 'Name', value: (row) => row.name },
    { header: 'Shop', value: (row) => row.shop?.name },
    ...Array.from({ length: count }, (_, index): CsvColumn<MonthRow> => ({
      header: String(index + 1),
      value: ({ days }) => (days[index] ? monthDayText(days[index]) : undefined),
    })),
    { header: 'Late', value: (row) => row.late },
    { header: 'Absent', value: (row) => row.absent },
    ...(hasLeave ? LEAVE_COLUMNS : []),
    { header: 'Waiting for HR', value: (row) => row.waiting },
  ];
  return { name: `attendance-${month}.csv`, content: toCsv(rows, columns) };
}
