import { clockOf } from '@/lib/hr/clock';
import { addDays, formatDay, formatMonth } from '@/lib/hr/dates';
import { EMPLOYMENT_TYPES } from '@/lib/hr/employee-status';
import type { EmployeeJob, JobFacts, JobField, RunOfMonth } from '@/lib/hr/job-types';
import type { StaffLoginState } from '@/lib/hr/login-types';

/** What a job can say, and what follows from a change of it. The website's features/hr/job/job-text and leaver-draft. */

export const JOB_FIELD: Record<JobField, string> = {
  shop: 'Shop', department: 'Department', designation: 'Designation', manager: 'Reports to', employmentType: 'Employment type', legalGroup: 'Legal group', apprentice: 'Apprentice',
};
export const JOB_FIELDS: readonly JobField[] = ['shop', 'department', 'designation', 'manager', 'employmentType', 'legalGroup', 'apprentice'];
export const LEGAL_GROUPS = [
  { value: 'MANAGER', label: 'Manager' },
  { value: 'SUPERVISOR', label: 'Supervisor' },
  { value: 'WORKER', label: 'Worker' },
  { value: 'TRAVELLING', label: 'Mainly travelling' },
] as const;
export const LEAVING_KINDS = [
  { value: 'RESIGNED', label: 'Resigned' },
  { value: 'DISMISSED', label: 'Dismissed' },
  { value: 'RETRENCHED', label: 'Retrenched' },
  { value: 'CONTRACT_ENDED', label: 'Contract ended' },
  { value: 'RETIRED', label: 'Retired' },
  { value: 'DIED', label: 'Died' },
  { value: 'OTHER', label: 'Other' },
] as const;

export const labelOf = (list: readonly { value: string; label: string }[], value: string): string => list.find((entry) => entry.value === value)?.label ?? value;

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
export const dayOf = (moment: string) => clockOf(moment).date;
export const enteredBy = (by: string, at: string) => `Entered by ${by} on ${formatDay(dayOf(at))}`;

/** The day whose job counts as the one of today: before somebody starts their joining day, and after they left the last one. */
export const personsDay = ({ joiningDay, lastDay }: EmployeeJob, today: string) =>
  joiningDay && joiningDay > today ? joiningDay : lastDay && lastDay.day < today ? lastDay.day : today;

/** A warning that stops nothing. Without a birth date nobody is treated as under 18. */
export function under18Text(dateOfBirth: string | null | undefined, day: string, hrMarks: boolean): string | null {
  if (!dateOfBirth || day >= `${Number(dateOfBirth.slice(0, 4)) + 18}${dateOfBirth.slice(4, 10)}`) return null;
  return `This person is under 18 on ${formatDay(day)}.${hrMarks ? ' HR always marks their days until the 18th birthday.' : ''}`;
}

/** Days HR may choose: from the first one that can still change (hooks/use-hr-attendance, useHrFirstDay) to one year ahead. */
export const lastOpenDay = (today: string) => `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
export const isOpenDay = (day: string, { firstDay, today }: { firstDay: string; today: string }) => day >= firstDay && day <= lastOpenDay(today);

/** "October 2026", "October 2026 and November 2026" */
export const inOneLine = (words: readonly string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]);

export const monthOf = ({ periodYear, periodMonth }: Pick<RunOfMonth, 'periodYear' | 'periodMonth'>) => `${periodYear}-${String(periodMonth).padStart(2, '0')}`;
/**
 * What is said about pay when the days from `first` to `last` count differently from now on. Null: there is no first or no last
 * one. `runs` is undefined for somebody who may not see them.
 */
function payText(first: string | null, last: string | null, today: string, runs: readonly RunOfMonth[] | undefined): string[] {
  if (!runs) return !first || first.slice(0, 7) <= today.slice(0, 7) ? ['If a month that this changes is already paid, that pay is not corrected by itself.'] : [];
  const paid = runs.filter(({ status }) => status === 'PAID').map(monthOf).filter((month) => (!first || month >= first.slice(0, 7)) && (!last || month <= last.slice(0, 7))).sort();
  return paid.length ? [`${inOneLine(paid.map(formatMonth))} ${paid.length === 1 ? 'is' : 'are'} already paid. Pay is not corrected by itself.`] : [];
}

/** Until which day the phone may still send. `entered`: when somebody wrote the last day down. */
const lastSendingDay = (day: string, entered: string) => addDays(day > entered ? day : entered, 2);

/** What the login can still do after the last day, and until when. The server keeps to the same days. */
function loginText(name: string, day: string, today: string, { lastDay: old, hrLogin }: EmployeeJob, login: StaffLoginState | undefined, entered = today): string[] {
  const sendsUntil = formatDay(lastSendingDay(day, entered));
  const pagesClose = day < today ? 'close at once' : `close on ${formatDay(addDays(day, 1))}`;
  const whileOpen = [`Payslips and requests in the phone app ${pagesClose}.`, `Check-ins that wait on the phone are taken until the end of ${sendsUntil}. Then the login is closed.`];
  switch (login) {
    case 'NOT_INVITED': case 'EXPIRED': return [];
    case 'INVITED': return [`The invitation to the phone app is cancelled after ${sendsUntil}.`];
    case 'JOINED': return whileOpen;
    case 'OTHER_LOGIN': return hrLogin ? [] : [`${name} has a paid login. It stays open until somebody closes it on the Users page.`];
    case 'BLOCKED':
      // One that HR has blocked stays so, and one that was closed for this same day.
      if (!old?.loginClosedAt || old.day === day) return [];
      return day < today ? [`The login of the phone app opens again, but only for check-ins that wait on the phone, until the end of ${sendsUntil}.`] : ['The login of the phone app opens again.', ...whileOpen];
    default: return [`If ${name} joined the phone app by invitation: payslips and requests ${pagesClose}, and check-ins that wait on the phone are taken until the end of ${sendsUntil}. Then the login is closed.`];
  }
}

/** The same for a login that works only for HR. It has nothing to send, so its pages close with the last day. */
function hrLoginText(name: string, day: string, today: string, { lastDay: old, hrLogin }: EmployeeJob): string[] {
  const isClosed = hrLogin === 'CLOSED';
  if (!hrLogin || (isClosed && (day < today || old?.day === day))) return [];
  return [...(isClosed ? [`The HR pages open again for ${name}.`] : []), `The HR pages close ${day < today ? 'at once' : `on ${formatDay(addDays(day, 1))}`} for ${name}.`];
}

export type KnownOfJob = {
  name: string;
  today: string;
  job: EmployeeJob;
  /** Undefined while it is not known. */
  login: StaffLoginState | undefined;
  runs: readonly RunOfMonth[] | undefined;
  isArchived: boolean;
  /** Whether the company has attendance, where HR marks the days of people under 18. */
  hasAttendance: boolean;
};

/** Nothing starts after a last day. The earliest first. */
function changesTakenBack({ lines }: EmployeeJob, day: string): string[] {
  const late = lines.flatMap(({ from }) => (from && from > day ? [`from ${formatDay(from)}`] : [])).reverse();
  if (!late.length) return [];
  return [late.length > 1 ? `The job changes ${inOneLine(late)} are taken back.` : `The job change ${late[0]} is taken back.`];
}

const LEAVES_ARCHIVE = 'The record leaves the archive.';

/** What follows from a last day, in the order it happens. Said before it is saved. */
export function lastDayEffects(day: string, { name, today, job, login, runs, isArchived }: KnownOfJob): string[] {
  const team = job.leads.length;
  const old = job.lastDay?.day;
  // The days between the two are paid now and were not before, or the other way round.
  const [earlier, later] = !old || day < old ? [day, old ?? null] : [old, day];
  return [
    day < today ? `${name} is marked as left at once.` : `${name} is on notice until then, and marked as left from ${formatDay(addDays(day, 1))}.`,
    ...(isArchived && day >= today ? [LEAVES_ARCHIVE] : []),
    ...changesTakenBack(job, day),
    ...(team ? [`${team === 1 ? '1 person reports' : `${team} people report`} to ${name}. Choose another manager for them.`] : []),
    ...loginText(name, day, today, job, login),
    ...hrLoginText(name, day, today, job),
    'The last wages are due within two working days after the last day.',
    ...(day === old ? [] : payText(addDays(earlier, 1), later, today, runs)),
  ];
}

/** After a last day that is long over there is nothing left to send. */
function loginEndsNow(login: StaffLoginState | undefined): string[] {
  if (login === 'JOINED') return ['The login of the phone app is closed.'];
  return login === 'INVITED' ? ['The invitation to the phone app is cancelled.'] : [];
}

/** What else goes with a record that is archived. Today becomes the last day of somebody who has none. */
export function archiveEffects({ name, today, job, login }: Pick<KnownOfJob, 'name' | 'today' | 'job' | 'login'>): string[] {
  const day = job.lastDay?.day ?? today;
  // Without a name the server took the day over by itself, and only the day counts.
  const entered = !job.lastDay ? today : job.lastDay.by ? dayOf(job.lastDay.at) : day;
  const ofLogin = lastSendingDay(day, entered) >= today ? loginText(name, day, today, job, login, entered) : loginEndsNow(login);
  return [...changesTakenBack(job, day), ...ofLogin, ...hrLoginText(name, day, today, job)];
}

/** Also of somebody who is on notice or has left without a last day. */
export function lastDayTakenBackEffects({ name, today, job: { lastDay, hrLogin }, login, runs, isArchived }: KnownOfJob): string[] {
  return [
    `${name} goes on working here.`,
    ...(isArchived ? [LEAVES_ARCHIVE] : []),
    // One that was reset since is gone.
    ...(lastDay?.loginClosedAt && login !== 'NOT_INVITED' ? [`The login of the phone app opens again. It was closed on ${formatDay(dayOf(lastDay.loginClosedAt))}.`] : []),
    // Without a last day nothing says who closed it, and one that HR has blocked stays so.
    ...(!lastDay && login === 'BLOCKED' ? ['If the login of the phone app was closed because this person had left, it opens again.'] : []),
    ...(hrLogin === 'CLOSED' ? [`The HR pages open again for ${name}.`] : []),
    ...(lastDay ? ['Job changes that were taken back because of the last day have to be entered again.', ...payText(addDays(lastDay.day, 1), null, today, runs)] : []),
  ];
}

export function joiningDayEffects(day: string, { today, job: { joiningDay: old, lines }, runs, hasAttendance }: KnownOfJob, dateOfBirth?: string | null): string[] {
  if (day === old) return [];
  const [first, next] = !old || old < day ? [old, day] : [day, old];
  // A change that starts on the joining day belongs to it, unless another one lies on the way or on the new day.
  const moves = lines.some(({ from }) => from && from === old) && !lines.some(({ from }) => from && from !== old && (!first || from >= first) && from <= next);
  return [
    ...(old && moves ? [`The job change from ${formatDay(old)} moves with it.`] : []),
    ...[under18Text(dateOfBirth, day, hasAttendance)].filter((text) => text !== null),
    ...payText(first, addDays(next, -1), today, runs),
  ];
}

/** What another last day does to the leaver runs that were made for the old one. A paid run stays as it is. */
export function leaverDraftText(runs: readonly RunOfMonth[] | undefined, employeeId: string, lastDay: string | undefined): string[] {
  const states = (runs ?? []).filter((run) => run.type === 'LEAVER' && !!lastDay && run.lastDay === lastDay && run.people?.some(({ id }) => id === employeeId)).map(({ status }) => status);
  // One that is no draft stops the change, so then no draft goes either.
  if (states.some((status) => status === 'REVIEW' || status === 'APPROVED')) return ['There is a leaver run for this day that is no draft. It has to go back to draft first.'];
  return states.includes('DRAFT') ? ['The draft of the leaver run is deleted, with what was typed for it. Start another one afterwards.'] : [];
}

/** The heading over the job that counts now: before the first day and after the last one there is no job of today. */
export function jobNowTitle({ joiningDay, lastDay }: EmployeeJob, today: string, hasLeft: boolean): string {
  if (joiningDay && joiningDay > today) return 'Job on the joining day';
  return hasLeft && lastDay && lastDay.day !== today ? 'Job on the last day' : 'Job today';
}
