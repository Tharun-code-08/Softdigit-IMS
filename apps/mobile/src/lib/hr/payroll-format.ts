import { formatMonth, longDate, longDayText } from '@/lib/hr/dates';
import type { ListedRun, RunStatus } from '@/lib/hr/pay-types';
import type { StatusName } from '@/lib/hr/status-words';

/** Amounts in words, and the names, states and addresses of payroll runs. The website's features/hr/payroll/payroll-format. */

/** Whole amounts without decimals, any other with both of them: "6,400" and "6,400.50", never "6,400.5". */
export function money(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
  return amount.toLocaleString('en-IN', { minimumFractionDigits: amount % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}
/** An amount as HR shows it: "₹6,400.50", "-₹4,295" below 0, or a dash when there is none. */
export function rupees(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  return Number(value) < 0 ? `-₹${money(-Number(value))}` : `₹${money(value)}`;
}
/** "40% of Basic pay" */
export const percentText = (percent: string, of: string | null | undefined) => `${percent}% of ${of ?? 'another part'}`;

export const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
/** Why a run of the new payroll shows a dash in place of its totals. `count`: whose payslips in it were hidden since. */
export const noTotalText = (count = 0) => `No total, because the pay of ${count > 0 ? people(count) : 'somebody'} is with the Owner.`;
/** Said to everybody but the Owner, where their pay is in no number. */
export const inOwnersRunText = (count: number) => `${people(count)} ${count === 1 ? 'is' : 'are'} in the Owner's run`;

/** MONTHLY: the run of HR, or with `ownerOnly` the Owner's own. LEAVER: the last pay of one person. EXTRA: a run beside the monthly one. */
export type RunType = 'MONTHLY' | 'LEAVER' | 'EXTRA';
/** `month` is YYYY-MM. */
type Run = { month: string; id?: string; ownerOnly?: boolean; type?: RunType; people?: readonly { name: string }[] };

type Period = Pick<ListedRun, 'periodYear' | 'periodMonth'>;
/** The month of a run as its address has it: 2026-12. */
export const monthOf = ({ periodYear, periodMonth }: Period) => `${periodYear}-${String(periodMonth).padStart(2, '0')}`;
/** As the server takes the month of a new run. */
export const periodOf = (month: string): Period => ({ periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5, 7)) });
/** A run of the server, for the names and the address below. */
export const withMonth = <T extends Period>(run: T): T & { month: string } => ({ ...run, month: monthOf(run) });

/** A leaver or an extra run, beside the monthly ones. */
export const isOtherRun = ({ type }: Pick<Run, 'type'>) => type === 'LEAVER' || type === 'EXTRA';
/** The address on the website. A month in it is the monthly run of HR. Every other run has its id there. */
export const runPath = (run: Omit<Run, 'people'>) => `/hr/payroll/runs/${(run.ownerOnly || isOtherRun(run)) && run.id ? run.id : run.month}`;

/** "January 2027", "Your own run, January 2027", "Leaver run: Asha Rao", "Extra run, January 2027" */
export function titleOfRun({ month, ownerOnly, type, people: inIt }: Run): string {
  const period = formatMonth(month);
  if (type === 'LEAVER') return `Leaver run: ${inIt?.[0]?.name ?? period}`;
  if (type === 'EXTRA') return `${ownerOnly ? 'Your own extra run' : 'Extra run'}, ${period}`;
  return ownerOnly ? `Your own run, ${period}` : period;
}
/** The parts of a run of the new payroll, as its address names them. */
export const RUN_PARTS = ['Inputs', 'Check', 'Payslips', 'Payments'] as const;
export type RunPart = (typeof RUN_PARTS)[number];

/** Inside a sentence: "January 2027 run", "leaver run of Asha Rao", "extra run of January 2027" */
export function runInWords({ month, type, people: inIt }: Run): string {
  const period = formatMonth(month);
  if (type === 'LEAVER') return `leaver run of ${inIt?.[0]?.name ?? period}`;
  return type === 'EXTRA' ? `extra run of ${period}` : `${period} run`;
}

export const RUN_STATUS: Record<RunStatus, StatusName> = { DRAFT: 'run-draft', REVIEW: 'run-review', APPROVED: 'run-approved', PAID: 'run-paid' };
/** An approved run of which some people are paid says so. */
export const runStatus = ({ status, paid }: Pick<ListedRun, 'status' | 'paid'>): StatusName => (status === 'APPROVED' && paid === 'PART' ? 'run-part' : RUN_STATUS[status]);
/** What kind of run it is, where it is not the monthly one of HR. */
export const runMarks = ({ type, ownerOnly }: Pick<ListedRun, 'type' | 'ownerOnly'>): StatusName[] => [
  ...(type === 'LEAVER' ? ['leaver-run' as const] : type === 'EXTRA' ? ['extra-run' as const] : []), ...(ownerOnly ? ['owner-run' as const] : []),
];
/** Whether somebody should have been paid by now. Before there are payments nobody is told to pay by a run. */
export const isLateRun = ({ payDue, status, paid }: Pick<ListedRun, 'payDue' | 'status' | 'paid'>, today: string) =>
  !!payDue && status === 'APPROVED' && paid !== undefined && paid !== 'ALL' && payDue < today;

/** The badge of a pay line. */
export const LINE_STATE = { CURRENT: 'current', UPCOMING: 'upcoming', ENDED: 'ended' } as const satisfies Record<string, StatusName>;

export const LEAVE_MAY_BE_OPEN = 'Unused leave, notice pay or gratuity may still be open.';
export const lastPayText = ({ lastDay, due, payOpen }: { lastDay: string; due: string; payOpen: boolean }) =>
  `Last working day ${longDate(lastDay)}. ${payOpen ? `Due on ${longDayText(due)}.` : LEAVE_MAY_BE_OPEN}`;
/** The list of runs with the window "Leaver run" open for this person. */
export const leaverRunPath = (employeeId: string) => `/hr/payroll?leaver=${encodeURIComponent(employeeId)}`;
