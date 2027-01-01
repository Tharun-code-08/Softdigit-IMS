import type { Person } from '@/lib/hr/attendance-types';
import { dayIn, timeOn } from '@/lib/hr/clock';
import { addDays, addMonths, formatDate, formatDay, formatLength } from '@/lib/hr/dates';
import { endOf, lengthText, shiftText } from '@/lib/hr/day-text';
import { EMPLOYMENT_TYPES } from '@/lib/hr/employee-status';
import type { HrFileAsked } from '@/lib/hr/fetch-file';
import { labelOf, LEAVING_KINDS } from '@/lib/hr/job-text';
import { daysText } from '@/lib/hr/leave-text';
import { people } from '@/lib/hr/payroll-format';
import type { DayLine, JoinerLeaverLine, JoinersLeaversAbout, PersonLine, ReportAbout, ReportAsked, ReportFormat } from '@/lib/hr/report-types';
import type { SortColumn } from '@/lib/hr/sort-rows';
import type { StatusName } from '@/lib/hr/status-words';

/** The reports about a period. The website's features/hr/reports. */

/** Those about attendance, and the one about the job histories, which the company has or does not have by itself. */
const DAYS_REPORTS = ['late', 'absent'] as const;
export type DaysReport = (typeof DAYS_REPORTS)[number];
export const REPORT_NAMES = ['attendance', ...DAYS_REPORTS, 'joiners-and-leavers'] as const;
export type ReportName = (typeof REPORT_NAMES)[number];
/** `address`: where the server has it, and its file below that. */
export const REPORTS: Record<ReportName, { tab: string; title: string; subtitle: string; address: string }> = {
  attendance: { tab: 'Attendance', title: 'Attendance report', subtitle: 'How many days everybody was present, absent, late or off.', address: '/attendance/reports/attendance' },
  late: { tab: 'Late', title: 'Late report', subtitle: 'Every day on which somebody came late.', address: '/attendance/reports/late' },
  absent: { tab: 'Absent', title: 'Absent report', subtitle: 'Every day on which somebody was absent, the whole day or half of it.', address: '/attendance/reports/absent' },
  'joiners-and-leavers': { tab: 'Joiners and leavers', title: 'Joiners and leavers', subtitle: 'Who joined and who left in this period.', address: '/payroll/reports/joiners-and-leavers' },
};
export const isAboutAttendance = (report: ReportName) => report !== 'joiners-and-leavers';

export const REPORT_WORDS = {
  notForYou: { title: 'Reports are for the Owner and HR', message: 'Ask the Owner or HR when you need one.' },
  notSwitchedOn: { title: 'This report is not switched on', message: 'Once it is switched on for your company, you see here who joined and who left.' },
  notStarted: { title: 'Attendance has not started', message: 'Nobody has a day of attendance in this period. Choose a later one, or another shop.' },
  nobodyHere: { title: 'Nobody works here in this period', message: 'Choose another period or another shop.' },
  nobodyMoved: { title: 'Nobody joined or left', message: 'Choose another period or another shop.' },
  nobodyFound: { title: 'Nobody found', action: 'Clear search' },
  nobodyLate: { title: 'Nobody came late', message: 'Everybody was on time in this period.' },
  nobodyAbsent: { title: 'Nobody was absent', message: 'No day in this period counts as absent. Yesterday and today can still change.' },
  aboutPeople: 'The numbers are days, and half a day is 0.5. A day without a check-in counts as absent only from the end of the next day. Until then it has no result yet.',
  aboutLate: 'Late counts from the start of the shift, once the minutes of grace are over. Somebody who comes late is still present.',
  aboutAbsent: 'A day without a check-in is in this list only from the end of the next day. Unpaid leave is not absence: the attendance report has it.',
  aboutJobs: 'The shop, the department and the rest are those of the day somebody joined or left. A last day that is still to come is in this report from that day on.',
} as const;
export const nobodyFoundText = (search: string) => `Nobody in this report has “${search}” in their name or number.`;
/** For one person whose days were opened from a number, once the page shows another period or shop. */
export const NO_DAYS_OF_PERSON = 'This person has no line in this report. Choose another period, or clear the search.';

/** At most this many days, the first and the last included. */
const MOST_DAYS = 92;
export type Period = Pick<ReportAsked, 'from' | 'to'>;
export const thisMonth = (today: string): Period => ({ from: `${today.slice(0, 7)}-01`, to: today });
export const lastMonth = (today: string): Period => ({ from: `${addMonths(today.slice(0, 7), -1)}-01`, to: addDays(`${today.slice(0, 7)}-01`, -1) });
export const QUICK = [{ value: 'this', label: 'This month', of: thisMonth }, { value: 'last', label: 'Last month', of: lastMonth }] as const;
export const isSamePeriod = (one: Period, other: Period) => one.from === other.from && one.to === other.to;

/** The period in an address. Without one: this month up to today. */
export function periodIn(address: Partial<Period>, today: string): Period {
  const { from, to } = thisMonth(today);
  return { from: address.from ? dayIn(address.from, today) : from, to: address.to ? dayIn(address.to, today) : to };
}
/** Why the server would refuse the period, or null. */
export function periodProblem({ from, to }: Period): string | null {
  if (to < from) return 'The last day cannot be before the first one.';
  return addDays(from, MOST_DAYS - 1) < to ? `Choose at most ${MOST_DAYS} days.` : null;
}
export const periodText = ({ from, to }: Period): string => (from === to ? formatDay(from) : `${formatDate(from)} to ${formatDate(to)}`);

/** By the same rule as the server's file: a part of the name or of the employee number. */
export function isSearched({ name, employeeCode }: Pick<Person, 'name' | 'employeeCode'>, search: string): boolean {
  const wanted = search.trim().toLowerCase();
  return name.toLowerCase().includes(wanted) || employeeCode.toLowerCase().includes(wanted);
}
/** "EMP-1, Main shop" */
export const aboutPerson = ({ employeeCode, shop }: Pick<Person, 'employeeCode' | 'shop'>): string => `${employeeCode}, ${shop?.name ?? 'No shop'}`;

/** The columns of everybody's days. One of leave is there only when somebody has some. */
type Count = Exclude<keyof PersonLine, keyof Person | 'lateMinutes'>;
const COUNTS: readonly { key: Count; label: string; isLeave?: true }[] = [
  { key: 'present', label: 'Present' },
  { key: 'absent', label: 'Absent' },
  { key: 'leave', label: 'On leave', isLeave: true },
  { key: 'unpaidLeave', label: 'Unpaid leave', isLeave: true },
  { key: 'off', label: 'Days off' },
  { key: 'holiday', label: 'Holidays' },
  { key: 'open', label: 'No result yet' },
  { key: 'late', label: 'Late' },
  { key: 'workedMinutes', label: 'Worked' },
  { key: 'closed', label: 'Closed automatically' },
  { key: 'waiting', label: 'Waiting for HR' },
];
const byName = { key: 'name', label: 'Name', of: ({ name }: Pick<Person, 'name'>) => name };
const countsIn = (lines: readonly PersonLine[]) => COUNTS.filter(({ key, isLeave }) => !isLeave || lines.some((line) => line[key] > 0));
export const peopleColumns = (lines: readonly PersonLine[]): SortColumn<PersonLine>[] => [byName, ...countsIn(lines).map(({ key, label }) => ({ key, label, of: (line: PersonLine) => line[key] }))];

function countText(line: PersonLine, key: Count): string {
  if (key === 'workedMinutes') return formatLength(line.workedMinutes);
  return key === 'late' && line.late > 0 ? `${line.late}, ${lengthText(line.lateMinutes)}` : String(line[key]);
}
/** Every number of one person. `lines`: those of everybody, which say whether there is leave. */
export const personFacts = (line: PersonLine, lines: readonly PersonLine[]) => countsIn(lines).map(({ key, label }) => ({ label, value: countText(line, key) }));
const IN_TEXT: readonly Count[] = ['present', 'absent', 'late'];
/** What stands in the folded row: "13.5 present, 1.5 absent, 2 late", and the number by which the list is sorted. */
export function personText(line: PersonLine, sortedBy = ''): string {
  const other = COUNTS.find(({ key }) => key === sortedBy && !IN_TEXT.includes(key));
  return [`${line.present} present, ${line.absent} absent, ${line.late} late`, ...(other ? [`${other.label}: ${countText(line, other.key)}`] : [])].join('\n');
}
/** The numbers that lead to the days behind them. */
export const daysBehind = ({ name, absent, late }: PersonLine): { report: DaysReport; label: string; about: string }[] => [
  ...(absent > 0 ? [{ report: 'absent' as const, label: 'Days absent', about: `${name}: ${daysText(absent)} absent` }] : []),
  ...(late > 0 ? [{ report: 'late' as const, label: 'Days late', about: `${name}: late on ${daysText(late)}` }] : []),
];

const halvesAbsent = ({ day }: DayLine) => [day.first, day.second].filter((half) => half === 'ABSENT').length / 2;
const shiftName = ({ day }: DayLine) => day.shift?.name ?? '';
export const daysColumns = (report: DaysReport): SortColumn<DayLine>[] => [
  byName,
  { key: 'date', label: 'Day', of: ({ day }) => day.date },
  { key: 'shift', label: 'Shift', of: shiftName },
  report === 'late' ? { key: 'late', label: 'Late', of: ({ day }) => day.lateMinutes } : { key: 'absent', label: 'Days absent', of: halvesAbsent },
  { key: 'checkIn', label: 'In', of: ({ day }) => day.checkIn ?? '' },
  { key: 'checkOut', label: 'Out', of: ({ day }) => endOf(day) ?? '' },
];
/** The day, the shift, and when they came and went. How late it was or how much of the day stands with the result. */
export function dayLines({ day }: DayLine): string[] {
  const { date, checkIn } = day;
  const end = endOf(day);
  return [formatDay(date), shiftText(day), `${checkIn ? `In ${timeOn(date, checkIn)}` : 'In: none'} · ${end ? `Out ${timeOn(date, end)}` : 'Out: none'}`];
}
export const dayMarks = ({ day: { waiting, closedAt, corrected } }: DayLine): StatusName[] => [...(waiting ? ['for-hr' as const] : []), ...(closedAt ? ['closed' as const] : []), ...(corrected ? ['corrected' as const] : [])];

const stepText = ({ step }: JoinerLeaverLine) => (step === 'JOINED' ? 'Joined' : 'Left');
const employmentText = ({ employmentType }: JoinerLeaverLine) => labelOf(EMPLOYMENT_TYPES, employmentType);
/** The server sends the oldest day first. */
export const JOINERS_COLUMNS: readonly SortColumn<JoinerLeaverLine>[] = [
  { key: 'day', label: 'Day', of: ({ day }) => day },
  byName,
  { key: 'step', label: 'Joined or left', of: stepText },
  { key: 'department', label: 'Department', of: ({ department }) => department?.name ?? '' },
  { key: 'designation', label: 'Designation', of: ({ designation }) => designation ?? '' },
  { key: 'employment', label: 'Employment type', of: employmentText },
];
/** "Left: Wed 23 Dec 2026, Resigned" */
export const joinerText = (line: JoinerLeaverLine): string => [`${stepText(line)}: ${formatDay(line.day)}`, line.leaving && labelOf(LEAVING_KINDS, line.leaving)].filter(Boolean).join(', ');
export const joinerFacts = (line: JoinerLeaverLine) => [
  { label: 'Department', value: line.department?.name ?? 'None' },
  { label: 'Designation', value: line.designation || 'None' },
  { label: 'Employment type', value: employmentText(line) },
];

/** Who is not in a report, and why. */
export const notStartedText = ({ notStarted }: Pick<ReportAbout, 'notStarted'>): string =>
  notStarted > 0 ? `${people(notStarted)} ${notStarted === 1 ? 'is' : 'are'} not in this report, because attendance has not started for them in this period.` : '';
export const dayMissingText = ({ noJoiningDay, noLastDay }: Pick<JoinersLeaversAbout, 'noJoiningDay' | 'noLastDay'>): string => [
  noJoiningDay > 0 && `${people(noJoiningDay)} in the company ${noJoiningDay === 1 ? 'has' : 'have'} no joining day, so this report cannot show when they joined.`,
  noLastDay > 0 && `${people(noLastDay)} left without a last day, so this report cannot show when they left.`,
].filter(Boolean).join(' ');

export const FORMATS: readonly { value: ReportFormat; label: string }[] = [{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }, { value: 'pdf', label: 'PDF' }];
/** The server makes the file, with the people that the search finds, and writes down who took it. */
export const reportFile = (report: ReportName, { from, to, shopId }: ReportAsked, search: string, format: ReportFormat): HrFileAsked => ({
  method: 'POST',
  path: `${REPORTS[report].address}/file`,
  body: { from, to, shopId, search: search.trim() || undefined, format },
  name: `${report}-${from}-to-${to}.${format}`,
});
