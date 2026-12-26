import { fill, htmlOf as tableHtml, type Columns, type Table, type TableHeading } from '../../common/spreadsheets/table-file';
import { parseDay } from '../payroll/pay-lines';
import type { PersonDto } from './attendance.dto';
import type { Day, DayState, HalfResult } from './day-result';
import type { DayLine, PersonLine, Report, ReportDay } from './report-lines';

/** The reports as tables for a file. The words are those of the attendance pages. */

export type Lines = { report: 'attendance'; lines: PersonLine[] } | { report: 'late' | 'absent'; lines: DayLine[] };
export type Heading = Omit<TableHeading, 'title'> & { report: Report };

export const TITLES: Record<Report, string> = { attendance: 'Attendance report', late: 'Late report', absent: 'Absent report' };

const HALF: Record<HalfResult, string> = { PRESENT: 'Present', ABSENT: 'Absent', LEAVE: 'On leave', UNPAID_LEAVE: 'Unpaid leave', OFF: 'Day off', HOLIDAY: 'Holiday' };
const STATE: Record<DayState, string> = {
  NO_ATTENDANCE: 'No attendance', COMING: 'Still to come', FREE: 'Day off', STARTS_LATER: 'Starts later', NOT_IN: 'Not in', WORKING: 'In', NOT_CHECKED_OUT: 'Not checked out',
  NOT_COMPLETE: 'Not complete', NO_SHIFT: 'No shift', TO_BE_MARKED: 'To be marked by HR',
  // Without halves: somebody worked on a day without a shift.
  DONE: 'No shift',
};

/** "Present", or "First half present, second half absent". With leave in one half the other one can be without a result. */
export function resultText({ state, first, second }: Pick<Day, 'state' | 'first' | 'second'>): string {
  if (!first && !second) return STATE[state];
  const textOf = (half: HalfResult | null) => (half ? HALF[half] : STATE[state]);
  return first === second ? textOf(first) : `First half ${textOf(first).toLowerCase()}, second half ${textOf(second).toLowerCase()}`;
}

/** "18:05", and "06:05, 24 Dec" when it is not on the day itself, such as the end of a night shift. */
export function clockIn(timeZone: string): (date: string, instant: string | null) => string {
  // One for the whole file: making one is slow.
  const format = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  return (date, instant) => {
    if (instant === null) return '';
    const parts = format.formatToParts(new Date(instant));
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((one) => one.type === type)!.value;
    const [on, time] = [`${part('year')}-${part('month')}-${part('day')}`, `${part('hour')}:${part('minute')}`];
    return on === date ? time : `${time}, ${parseDay(on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`;
  };
}

const PERSON: Columns<PersonDto> = [
  ['Employee number', (line) => line.employeeCode], ['Name', (line) => line.name], ['Shop', (line) => line.shop?.name ?? ''],
];
const yesNo = (yes: boolean) => (yes ? 'Yes' : 'No');
const halvesAbsent = ({ first, second }: ReportDay) => [first, second].filter((half) => half === 'ABSENT').length / 2;

export function tableOf({ report, lines }: Lines, timeZone: string): Table {
  if (report === 'attendance') {
    return fill<PersonLine>(lines, [
      ...PERSON,
      ['Present', (line) => line.present], ['Absent', (line) => line.absent], ['On leave', (line) => line.leave], ['Unpaid leave', (line) => line.unpaidLeave],
      ['Days off', (line) => line.off], ['Holidays', (line) => line.holiday], ['No result yet', (line) => line.open],
      ['Days late', (line) => line.late], ['Minutes late', (line) => line.lateMinutes], ['Minutes worked', (line) => line.workedMinutes],
      ['Closed automatically', (line) => line.closed], ['Waiting for HR', (line) => line.waiting],
    ]);
  }
  const clock = clockIn(timeZone);
  return fill<DayLine>(lines, [
    ...PERSON,
    ['Date', ({ day }) => day.date], ['Shift', ({ day: { shift } }) => (shift ? `${shift.name}, ${shift.starts} to ${shift.ends}` : '')],
    ...(report === 'late' ? [['Minutes late', ({ day }) => day.lateMinutes]] : [['Days absent', ({ day }) => halvesAbsent(day)]]) as Columns<DayLine>,
    ['In', ({ day }) => clock(day.date, day.checkIn)], ['Out', ({ day }) => clock(day.date, day.checkOut)], ['Closed automatically at', ({ day }) => clock(day.date, day.closedAt)],
    ['Result', ({ day }) => resultText(day)], ['Waiting for HR', ({ day }) => yesNo(day.waiting)], ['Corrected by HR', ({ day }) => yesNo(day.corrected)],
  ]);
}

/** The page of a PDF. */
export const htmlOf = (table: Table, { report, ...heading }: Heading): string => tableHtml(table, { ...heading, title: TITLES[report] });
