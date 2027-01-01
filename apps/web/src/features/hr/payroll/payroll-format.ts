import type { NotCalculated, PayrollRun, RunType, StructureLine } from '@/hooks/use-payroll';
import { MONTH_NAMES } from '@/hooks/use-payroll';
import { getRegionalFormat } from '@/lib/regional-format';
import { longDate, longDayText } from '../data/dates';

export const STATUS_LABEL: Record<PayrollRun['status'], string> = {
  DRAFT: 'Draft',
  REVIEW: 'In review',
  APPROVED: 'Approved',
  PAID: 'Paid',
};

export const REASON_LABEL: Record<NotCalculated['reason'], string> = {
  NO_PAY_LINES: 'no pay is set',
  // About the pay, not the person: an amount keeps the pay basis it was typed with.
  HOURLY: 'pay is per hour for some or all of this month, and hours are not recorded yet',
  LEFT_WITHOUT_LAST_DAY: 'has left, but no last working day is set',
  LAST_DAY_IN_PAST: 'still active, but the last working day is in the past',
};

/** The badge of a pay line. */
export const LINE_STATE = { CURRENT: 'current', UPCOMING: 'upcoming', ENDED: 'ended' } as const satisfies Record<StructureLine['state'], string>;

export const periodLabel = (run: Pick<PayrollRun, 'periodYear' | 'periodMonth'>) => `${MONTH_NAMES[run.periodMonth - 1]} ${run.periodYear}`;

/** Whole amounts without decimals, any other with both of them: "6,400" and "6,400.50", never "6,400.5". */
export function money(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
  return amount.toLocaleString('en-IN', { minimumFractionDigits: amount % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

export const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;

/** Today as YYYY-MM-DD in the company's time zone, which is what the server checks a payment date against. */
export function companyToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: getRegionalFormat().timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: 'year' | 'month' | 'day') => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The calendar day before a date, both YYYY-MM-DD (a time after the date is ignored). */
export function dayBefore(date: string): string {
  // Not Date.UTC(year, …): it takes the year 20 for 1920.
  const day = new Date(`${date.slice(0, 10)}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

/**
 * Pay is counted by day, so the first amount of a component starts with the month (or the joining date), not today:
 * otherwise pay typed late in the month would cover only the days that are left. An amount that is only planned is
 * suggested to be replaced from its own first day. '' while it cannot be known yet.
 */
export function suggestedFrom(componentId: string, lines: StructureLine[] | undefined, joiningDate: string | null | undefined, runMonth: string | null): string {
  if (!componentId || !lines || joiningDate === undefined) return '';
  const today = companyToday();
  const ofComponent = lines.filter((l) => l.componentId === componentId);
  if (ofComponent.length > 0) {
    // The server sends them oldest first.
    return ofComponent.every((l) => l.state === 'UPCOMING') ? ofComponent[0].effectiveFrom.slice(0, 10) : today;
  }
  const monthStart = `${runMonth ?? today.slice(0, 7)}-01`;
  return joiningDate && joiningDate > monthStart ? joiningDate : monthStart;
}

/** A month in the address like 2026-12, or null for anything else. */
export const monthInAddress = (value: string | null): string | null => (value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null);

/** The number of people in a COMPONENT_IN_USE or LATER_PAY_LINES refusal, when the server sent it. */
export function employeeCountOf(err: unknown): number | null {
  const details = (err as { response?: { data?: { error?: { details?: { employeeCount?: unknown } } } } }).response?.data?.error?.details;
  return typeof details?.employeeCount === 'number' ? details.employeeCount : null;
}

/** An amount as HR shows it: "₹6,400.50", "-₹4,295" below 0, or a dash when there is none. */
export const rupees = (value: string | number | null | undefined) => {
  if (value === null || value === undefined || value === '') return '—';
  return Number(value) < 0 ? `-₹${money(-Number(value))}` : `₹${money(value)}`;
};

/** Why a run of the new payroll shows a dash in place of its totals. `count`: whose payslips in it were hidden since. */
export const noTotalText = (count = 0) => `No total, because the pay of ${count > 0 ? people(count) : 'somebody'} is with the Owner.`;

/** "40% of Basic pay" */
export const percentText = (percent: string, of: string | null | undefined) => `${percent}% of ${of ?? 'another part'}`;

/** The month of a run as its address has it: 2026-12. */
export const monthOf = (run: Pick<PayrollRun, 'periodYear' | 'periodMonth'>) => `${run.periodYear}-${String(run.periodMonth).padStart(2, '0')}`;
/** What tells the files of a month apart: nothing for the monthly run. */
export const kindInName = ({ id, type }: { id: string; type?: RunType }) => (!type || type === 'MONTHLY' ? '' : `-${type.toLowerCase()}-${id.slice(0, 4)}`);
/** Of a file with everybody of a run: which run it is, and whether pay stands in it that only the Owner sees. Not each file of a month is for others. */
export const markInName = (run: Parameters<typeof kindInName>[0] & { ownerOnly?: boolean; hiddenSinceCount?: number }, isOwner: boolean) =>
  `${kindInName(run)}${run.ownerOnly ? '-own' : isOwner && run.hiddenSinceCount ? '-with-hidden-pay' : ''}`;
/** A month like "2026-12", as the server names the period of a run. */
export const periodOf = (month: string) => ({ periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5, 7)) });
/** A month in the address is the monthly run of HR. Every other run has its id there. */
export const runPath = (run: Pick<PayrollRun, 'periodYear' | 'periodMonth'> & { id?: string; ownerOnly?: boolean; type?: RunType }) =>
  `/hr/payroll/runs/${(run.ownerOnly || isOtherRun(run)) && run.id ? run.id : monthOf(run)}`;

/** A leaver or an extra run, beside the monthly ones. */
export const isOtherRun = ({ type }: { type?: RunType }) => type === 'LEAVER' || type === 'EXTRA';

type NamedRun = Pick<PayrollRun, 'periodYear' | 'periodMonth'> & { type?: RunType; ownerOnly?: boolean; people?: { name: string }[] };
/** "January 2027", "Your own run, January 2027", "Leaver run: Asha Rao", "Extra run, January 2027" */
export function titleOfRun(run: NamedRun): string {
  if (run.type === 'LEAVER') return `Leaver run: ${run.people?.[0]?.name ?? periodLabel(run)}`;
  if (run.type === 'EXTRA') return `${run.ownerOnly ? 'Your own extra run' : 'Extra run'}, ${periodLabel(run)}`;
  return run.ownerOnly ? `Your own run, ${periodLabel(run)}` : periodLabel(run);
}
/** Inside a sentence: "January 2027 run", "leaver run of Asha Rao", "extra run of January 2027" */
export function runInWords(run: NamedRun): string {
  if (run.type === 'LEAVER') return `leaver run of ${run.people?.[0]?.name ?? periodLabel(run)}`;
  return run.type === 'EXTRA' ? `extra run of ${periodLabel(run)}` : `${periodLabel(run)} run`;
}

export const LEAVE_MAY_BE_OPEN = 'Unused leave, notice pay or gratuity may still be open.';
export const lastPayText = ({ lastDay, due, payOpen }: { lastDay: string; due: string; payOpen: boolean }) =>
  `Last working day ${longDate(lastDay)}. ${payOpen ? `Due on ${longDayText(due)}.` : LEAVE_MAY_BE_OPEN}`;
/** The list of runs with the window "Leaver run" open for this person. */
export const leaverRunPath = (employeeId: string) => `/hr/payroll?leaver=${encodeURIComponent(employeeId)}`;
