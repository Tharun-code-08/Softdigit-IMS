import { MOST_REPORT_DAYS, type Report, type ReportAsked } from '@/hooks/use-attendance-reports';
import type { Person } from '@/hooks/use-attendance';
import { addDays, addMonths } from '../data/dates';
import { dayIn } from '../attendance/clock';

export type ReportName = Report | 'joiners-and-leavers';
/** `address`: where the server has it, and its file below that. */
export const REPORTS: Record<ReportName, { tab: string; title: string; subtitle: string; to: string; address: string }> = {
  attendance: { tab: 'Attendance', title: 'Attendance report', subtitle: 'How many days everybody was present, absent, late or off.', to: '/hr/reports', address: '/attendance/reports/attendance' },
  late: { tab: 'Late', title: 'Late report', subtitle: 'Every day on which somebody came late.', to: '/hr/reports/late', address: '/attendance/reports/late' },
  absent: { tab: 'Absent', title: 'Absent report', subtitle: 'Every day on which somebody was absent, the whole day or half of it.', to: '/hr/reports/absent', address: '/attendance/reports/absent' },
  'joiners-and-leavers': { tab: 'Joiners and leavers', title: 'Joiners and leavers', subtitle: 'Who joined and who left in this period.', to: '/hr/reports/joiners-and-leavers', address: '/payroll/reports/joiners-and-leavers' },
};

export type Period = Pick<ReportAsked, 'from' | 'to'>;

export const thisMonth = (today: string): Period => ({ from: `${today.slice(0, 7)}-01`, to: today });
export function lastMonth(today: string): Period {
  const first = `${today.slice(0, 7)}-01`;
  return { from: `${addMonths(today.slice(0, 7), -1)}-01`, to: addDays(first, -1) };
}

/** The period in the address. Without one: this month up to today. */
export function periodIn(params: URLSearchParams, today: string): Period {
  const { from, to } = thisMonth(today);
  return { from: params.has('from') ? dayIn(params.get('from')!, today) : from, to: params.has('to') ? dayIn(params.get('to')!, today) : to };
}

/** Why the server would refuse the period, or null. */
export function problemOf({ from, to }: Period): string | null {
  if (to < from) return 'The last day cannot be before the first one.';
  return addDays(from, MOST_REPORT_DAYS - 1) < to ? `Choose at most ${MOST_REPORT_DAYS} days.` : null;
}

/** By the same rule as the server's file: a part of the name or of the employee number. */
export function isSearched({ name, employeeCode }: Pick<Person, 'name' | 'employeeCode'>, search: string): boolean {
  const wanted = search.trim().toLowerCase();
  return name.toLowerCase().includes(wanted) || employeeCode.toLowerCase().includes(wanted);
}

/** Below the name: a column for the shop would push the marks off the screen. */
export const aboutPerson = ({ employeeCode, shop }: Pick<Person, 'employeeCode' | 'shop'>) => `${employeeCode}, ${shop?.name ?? 'No shop'}`;

/** "12 days", "1 day", "0.5 days" */
export const days = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;
