import type { EmployeeJob, JobFacts, JobField, LeavingKind, LegalGroup } from '@/hooks/use-employee-job';
import type { PayrollRun } from '@/hooks/use-payroll';
import type { StaffLoginState } from '@/hooks/use-staff-logins';
import { getApiErrorCode } from '@/lib/api-error';
import { getRegionalFormat } from '@/lib/regional-format';
import { addDays, addMonths, formatDay, formatMonth } from '../data/dates';
import { EMPLOYMENT_TYPES } from '../employees/employee-status';
import { companyToday, monthOf } from '../payroll/payroll-format';

export const JOB_FIELD: Record<JobField, string> = {
  shop: 'Shop', department: 'Department', designation: 'Designation', manager: 'Reports to', employmentType: 'Employment type', legalGroup: 'Legal group', apprentice: 'Apprentice',
};
export const LEGAL_GROUPS: { value: LegalGroup; label: string }[] = [
  { value: 'MANAGER', label: 'Manager' },
  { value: 'SUPERVISOR', label: 'Supervisor' },
  { value: 'WORKER', label: 'Worker' },
  { value: 'TRAVELLING', label: 'Mainly travelling' },
];
export const LEAVING_KINDS: { value: LeavingKind; label: string }[] = [
  { value: 'RESIGNED', label: 'Resigned' },
  { value: 'DISMISSED', label: 'Dismissed' },
  { value: 'RETRENCHED', label: 'Retrenched' },
  { value: 'CONTRACT_ENDED', label: 'Contract ended' },
  { value: 'RETIRED', label: 'Retired' },
  { value: 'DIED', label: 'Died' },
  { value: 'OTHER', label: 'Other' },
];
export const labelOf = <T extends string>(list: readonly { value: T | string; label: string }[], value: T) => list.find((entry) => entry.value === value)?.label ?? value;

export function factText(field: JobField, facts: JobFacts): string {
  switch (field) {
    case 'employmentType': return labelOf(EMPLOYMENT_TYPES, facts.employmentType);
    case 'legalGroup': return facts.legalGroup ? labelOf(LEGAL_GROUPS, facts.legalGroup) : 'Not chosen';
    case 'apprentice': return facts.apprentice ? 'Yes' : 'No';
    case 'designation': return facts.designation || 'None';
    default: return facts[field]?.name ?? 'None';
  }
}

/** The day of a moment, as the company counts days. */
export const dayOf = (moment: string) => companyToday(new Date(moment));

/** The day whose job counts as the one of today: before somebody starts their joining day, and after they left the last one. */
export const personsDay = ({ joiningDay, lastDay }: EmployeeJob, today: string) =>
  joiningDay && joiningDay > today ? joiningDay : lastDay && lastDay.day < today ? lastDay.day : today;

/** Days HR may choose: from the first day of last month to one year ahead. */
export const firstOpenDay = (today: string) => `${addMonths(today.slice(0, 7), -1)}-01`;
export const isOpenDay = (day: string, today: string) => day >= firstOpenDay(today) && day <= `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;

/** "October 2026", "October 2026 and November 2026" */
const inOneLine = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]);

/**
 * What is said about pay when the days from `first` to `last` count differently from now on. Null: there is no first or no last
 * one. `runs` is undefined for somebody who may not see them.
 */
function payText(first: string | null, last: string | null, today: string, runs: PayrollRun[] | undefined): string[] {
  if (!runs) return !first || first.slice(0, 7) <= today.slice(0, 7) ? ['If a month that this changes is already paid, that pay is not corrected by itself.'] : [];
  const paid = runs.filter(({ status }) => status === 'PAID').map(monthOf).filter((month) => (!first || month >= first.slice(0, 7)) && (!last || month <= last.slice(0, 7))).sort();
  return paid.length ? [`${inOneLine(paid.map(formatMonth))} ${paid.length === 1 ? 'is' : 'are'} already paid. Pay is not corrected by itself.`] : [];
}

/** What the login can still do after the last day, and until when. The server keeps to the same days. */
function loginText(name: string, day: string, today: string, { lastDay: old }: EmployeeJob, login: StaffLoginState | undefined): string[] {
  const sendsUntil = formatDay(addDays(day > today ? day : today, 2));
  const pagesClose = day < today ? 'close at once' : `close on ${formatDay(addDays(day, 1))}`;
  const whileOpen = [`Payslips and requests in the phone app ${pagesClose}.`, `Check-ins that wait on the phone are taken until the end of ${sendsUntil}. Then the login is closed.`];
  switch (login) {
    case 'NOT_INVITED': case 'EXPIRED': return [];
    case 'INVITED': return [`The invitation to the phone app is cancelled after ${sendsUntil}.`];
    case 'JOINED': return whileOpen;
    case 'OTHER_LOGIN': return [`${name} has a paid login. It stays open until somebody closes it on the Users page.`];
    case 'BLOCKED':
      // One that HR has blocked stays so, and one that was closed for this same day.
      if (!old?.loginClosedAt || old.day === day) return [];
      return day < today ? [`The login of the phone app opens again, but only for check-ins that wait on the phone, until the end of ${sendsUntil}.`] : ['The login of the phone app opens again.', ...whileOpen];
    default: return [`If ${name} joined the phone app by invitation: payslips and requests ${pagesClose}, and check-ins that wait on the phone are taken until the end of ${sendsUntil}. Then the login is closed.`];
  }
}

type Known = {
  name: string;
  today: string;
  job: EmployeeJob;
  /** Undefined while it is not known. */
  login: StaffLoginState | undefined;
  runs: PayrollRun[] | undefined;
};

/** What follows from a last day, in the order it happens. Said before it is saved. */
export function lastDayEffects(day: string, { name, today, job, login, runs }: Known): string[] {
  const lateChanges = job.lines.flatMap((line) => (line.from && line.from > day ? [`from ${formatDay(line.from)}`] : [])).reverse();
  const team = job.leads.length;
  const old = job.lastDay?.day;
  // The days between the two are paid now and were not before, or the other way round.
  const [earlier, later] = !old || day < old ? [day, old ?? null] : [old, day];
  return [
    day < today ? `${name} is marked as left at once.` : `${name} is on notice until then, and marked as left from ${formatDay(addDays(day, 1))}.`,
    ...(lateChanges.length ? [`The job change${lateChanges.length > 1 ? 's' : ''} ${inOneLine(lateChanges)} ${lateChanges.length > 1 ? 'are' : 'is'} taken back.`] : []),
    ...(team ? [`${team === 1 ? '1 person reports' : `${team} people report`} to ${name}. Choose another manager for them.`] : []),
    ...loginText(name, day, today, job, login),
    'The last wages are due within two working days after the last day.',
    ...(day === old ? [] : payText(addDays(earlier, 1), later, today, runs)),
  ];
}

export function lastDayTakenBackEffects({ name, today, job: { lastDay }, runs }: Known): string[] {
  return [
    `${name} goes on working here.`,
    ...(lastDay?.loginClosedAt ? [`The login of the phone app opens again. It was closed on ${formatDay(dayOf(lastDay.loginClosedAt))}.`] : []),
    'Job changes that were taken back because of the last day have to be entered again.',
    ...(lastDay ? payText(addDays(lastDay.day, 1), null, today, runs) : []),
  ];
}

export function joiningDayEffects(day: string, { today, job: { joiningDay: old, lines }, runs }: Known): string[] {
  if (day === old) return [];
  const [first, next] = !old || old < day ? [old, day] : [day, old];
  return [
    ...(old && lines.some(({ from }) => from === old) ? [`The job change from ${formatDay(old)} moves with it.`] : []),
    ...payText(first, addDays(next, -1), today, runs),
  ];
}

/** Who changed the job since the page was opened, and when. Null for every other refusal. */
export function changedMeanwhile(err: unknown): string | null {
  if (getApiErrorCode(err) !== 'CHANGED_MEANWHILE') return null;
  const { by, at } = (err as { response: { data: { error: { details?: { by?: string | null; at?: string | null } } } } }).response.data.error.details ?? {};
  const who = by ? `Changed by ${by}` : 'Somebody else changed this';
  if (!at) return `${who}.`;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: getRegionalFormat().timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(at));
  return dayOf(at) === companyToday() ? `${who} at ${time}.` : `${who} on ${formatDay(dayOf(at))} at ${time}.`;
}
