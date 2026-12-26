import type { ClosedPerson, ClosingMonth, OpenKind, OpenLine, PayDay } from '@/hooks/use-hr-months';
import type { CsvColumn } from '@/lib/csv';
import { stampText } from '../attendance/clock';
import { lengthText } from '../attendance/day-text';
import { daysText } from '../leave/leave-text';
import { people as peopleText } from '../payroll/payroll-format';
import type { StatusName } from '../ui/status';

export const OPEN_KIND: Record<OpenKind, { many: string; one: string }> = {
  REQUEST: { many: 'Requests', one: 'A request waits for an answer' },
  CHECK_IN: { many: 'Check-ins', one: 'A check-in has to be looked at' },
  NEW_PHONE: { many: 'New phones', one: 'A new phone waits, and has checked in' },
  CHECK_OUT: { many: 'Check-outs', one: 'The end of the work is not confirmed' },
  DAY: { many: 'Days', one: 'The day is not settled' },
  EXTRA_TIME: { many: 'Extra time', one: 'Extra time is not confirmed' },
  HOLIDAY_WORK: { many: 'Work on holidays', one: 'Nothing is chosen for work on a holiday' },
};
const ABOUT = { CORRECTION: 'A request for a correction waits', LEAVE: 'A request for leave waits', PERMISSION: 'A request for permission waits' };
export const openText = ({ code, about }: OpenLine) => (about ? ABOUT[about] : OPEN_KIND[code].one);

/** Where it is settled. */
export function openLink({ code, employeeId, date, about, requestId }: OpenLine): string {
  if (about === 'LEAVE') return `/hr/leave/requests?open=${requestId}`;
  if (about === 'PERMISSION') return `/hr/leave/permission?month=${date.slice(0, 7)}&open=${requestId}`;
  if (code === 'NEW_PHONE') return `/hr/employees/${employeeId}?tab=login`;
  return `/hr/attendance/month?month=${date.slice(0, 7)}&open=${employeeId}&day=${date}`;
}

export const MONTH_STATUS: Record<ClosingMonth['status'], StatusName> = { OPEN: 'month-open', LOCKED: 'month-closed', PAID: 'month-paid' };

/** "Closed by Meena, 2 Feb 2027, 10:26. 14 people. 1 person was closed alone." */
export function closedText({ lockedBy, lockedAt, people, closedAlone }: ClosingMonth): string {
  return [
    lockedAt && `Closed by ${lockedBy ?? 'a former user'}, ${stampText(lockedAt)}.`, people !== null && `${peopleText(people)}.`,
    closedAlone > 0 && `${peopleText(closedAlone)} closed alone.`,
  ].filter(Boolean).join(' ');
}

/** "20 present, 4.5 on leave, 1.5 unpaid, 4 days off, 1 holiday" */
export function daysOfText({ sums: { days } }: ClosedPerson): string {
  const parts: [number, string][] = [[days.PRESENT, 'present'], [days.LEAVE, 'on leave'], [days.UNPAID_LEAVE, 'on unpaid leave'], [days.ABSENT, 'absent'], [days.OFF, 'off'], [days.HOLIDAY, 'on holidays']];
  return parts.filter(([count]) => count > 0).map(([count, what]) => `${count} ${what}`).join(', ') || 'No days';
}
export const leaveLeftText = ({ leave }: ClosedPerson) => leave.map(({ shortName, left }) => `${shortName} ${left}`).join(', ');

/** "1 day unpaid, 0.5 days of it absent" */
const unpaidText = ({ unpaidHalves, absentHalves }: PayDay) => (unpaidHalves ? `${daysText(unpaidHalves / 2)} unpaid${absentHalves ? `, ${absentHalves === unpaidHalves ? 'all' : daysText(absentHalves / 2)} of it absent` : ''}` : 'fully paid');
export const paidChangeText = ({ before, after }: { before: PayDay; after: PayDay }) => `Until now ${unpaidText(before)}, then ${unpaidText(after)}. A later payroll run pays or takes the difference where the days for the pay come from attendance. Where they are typed, put it right in the payroll.`;

const minutes = (value: number) => (value ? lengthText(value) : '');
export const PEOPLE_EXPORT: CsvColumn<ClosedPerson>[] = [
  { header: 'Employee number', value: (row) => row.employeeCode }, { header: 'Name', value: (row) => row.name }, { header: 'Shop', value: (row) => row.shop?.name },
  { header: 'Present', value: (row) => row.sums.days.PRESENT }, { header: 'On leave', value: (row) => row.sums.days.LEAVE }, { header: 'Unpaid leave', value: (row) => row.sums.days.UNPAID_LEAVE },
  { header: 'Absent', value: (row) => row.sums.days.ABSENT }, { header: 'Days off', value: (row) => row.sums.days.OFF }, { header: 'Holidays', value: (row) => row.sums.days.HOLIDAY },
  { header: 'Holidays worked for double pay', value: (row) => row.sums.holidaysWorked }, { header: 'Worked', value: (row) => minutes(row.sums.worked) }, { header: 'Extra time confirmed', value: (row) => minutes(row.sums.extra) },
  { header: 'Paid permission', value: (row) => minutes(row.sums.permission) }, { header: 'Unpaid permission', value: (row) => minutes(row.sums.overLimit) }, { header: 'Late and early', value: (row) => minutes(row.sums.missed) },
  { header: 'Leave left', value: leaveLeftText },
];
