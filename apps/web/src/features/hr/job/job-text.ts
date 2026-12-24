import { addDays, addMonths, formatDay } from '../data/dates';
import { EMPLOYMENT_TYPES } from '../employees/employee-status';
import type { Job, JobFacts, JobField, LeavingKind, LegalGroup } from './job-types';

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

/** Days HR may choose: from the first day of last month to one year ahead. */
export const firstOpenDay = (today: string) => `${addMonths(today.slice(0, 7), -1)}-01`;

const PAID_MONTH = 'If that month is already paid, the pay is not corrected by itself.';
/** Said before a first or last day changes: the old day and the new one both count. */
export const paidMonthNote = (today: string, ...days: (string | null | undefined)[]) => (days.some((day) => day && day < `${today.slice(0, 7)}-01`) ? PAID_MONTH : '');

/** What follows from a last day, in the order it happens. Said before it is saved. */
export function lastDayEffects({ name, day, today, job }: { name: string; day: string; today: string; job: Job }): string[] {
  const sendsUntil = addDays(day > today ? day : today, 2);
  const lateChanges = job.lines.flatMap((line) => (line.from && line.from > day ? [formatDay(line.from)] : [])).reverse();
  const team = job.leads.length;
  const paid = paidMonthNote(today, day, job.lastDay?.day !== day ? job.lastDay?.day : null);
  return [
    day < today ? `${name} is marked as left at once.` : `${name} is on notice until then, and marked as left from ${formatDay(addDays(day, 1))}.`,
    ...(lateChanges.length ? [`The job change from ${lateChanges.join(' and from ')} is taken back.`] : []),
    ...(team ? [`${team === 1 ? '1 person reports' : `${team} people report`} to ${name}. Choose another manager for them.`] : []),
    day < today ? 'Payslips and requests in the phone app close at once.' : `Payslips and requests in the phone app close on ${formatDay(addDays(day, 1))}.`,
    `Check-ins that wait on the phone are taken until the end of ${formatDay(sendsUntil)}. Then the login is closed.`,
    'The last wages are due within two working days after the last day.',
    ...(paid ? [paid] : []),
  ];
}
