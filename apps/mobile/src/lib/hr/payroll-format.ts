import { formatMonth, longDate, longDayText } from '@/lib/hr/dates';

/** Amounts, and the names and addresses of payroll runs: what of the website's features/hr/payroll/payroll-format this app needs so far. */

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

export const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;

/** MONTHLY: the run of HR, or with `ownerOnly` the Owner's own. LEAVER: the last pay of one person. EXTRA: a run beside the monthly one. */
export type RunType = 'MONTHLY' | 'LEAVER' | 'EXTRA';
/** `month` is YYYY-MM. */
type Run = { month: string; id?: string; ownerOnly?: boolean; type?: RunType; people?: readonly { name: string }[] };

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

export const LEAVE_MAY_BE_OPEN = 'Unused leave, notice pay or gratuity may still be open.';
export const lastPayText = ({ lastDay, due, payOpen }: { lastDay: string; due: string; payOpen: boolean }) =>
  `Last working day ${longDate(lastDay)}. ${payOpen ? `Due on ${longDayText(due)}.` : LEAVE_MAY_BE_OPEN}`;
/** The list of runs with the window "Leaver run" open for this person. */
export const leaverRunPath = (employeeId: string) => `/hr/payroll?leaver=${encodeURIComponent(employeeId)}`;
