import { formatDay } from '@/lib/hr/dates';
import { personsDay } from '@/lib/hr/job-text';
import type { EmployeeJob, JobFacts, JobLine, LeavingKind, LegalGroup } from '@/lib/hr/job-types';
import type { EmploymentType } from '@/lib/hr/employee-types';
import type { PersonRef } from '@/lib/hr/people';

/** The forms that change a job: what is typed, what is sent, and what is wrong with it. The website's features/hr/job, ChangeJobDrawer and LastDayDialogs. */

export type JobValues = {
  shopId: string | null;
  departmentId: string | null;
  designation: string;
  /** Whole, so that the field can show the name. */
  manager: PersonRef | null;
  employmentType: EmploymentType;
  legalGroup: LegalGroup | null;
  apprentice: boolean;
};
/** Of the fields of the job only those that somebody has touched. The others follow the day that is chosen. */
export type JobForm = Partial<JobValues> & { job: EmployeeJob; from: string; reason: string };
export const jobFormOf = (job: EmployeeJob, today: string): JobForm => ({ job, from: personsDay(job, today), reason: '' });

const valuesOf = ({ shop, department, designation, manager, employmentType, legalGroup, apprentice }: JobFacts): JobValues =>
  ({ shopId: shop?.id ?? null, departmentId: department?.id ?? null, designation: (designation ?? '').trim(), manager, employmentType, legalGroup, apprentice });

/** What holds on a day. Lines come newest first. */
export const lineOn = ({ lines }: EmployeeJob, day: string): JobLine => lines.find((line) => !line.from || line.from <= day) ?? lines[lines.length - 1];

/** Every field as it stands in the form: what holds on the chosen day, under what was touched. */
export function shownJob({ job, from, reason: _reason, ...touched }: JobForm): JobValues {
  return { ...valuesOf(lineOn(job, from)), ...touched };
}

/** Only what is different from the chosen day on, under the names of the server. */
export function jobChanges(form: JobForm) {
  const before = valuesOf(lineOn(form.job, form.from));
  const { designation, manager, ...others } = shownJob(form);
  const changed = (Object.keys(others) as (keyof typeof others)[]).filter((field) => others[field] !== before[field]);
  return {
    ...(Object.fromEntries(changed.map((field) => [field, others[field]])) as Partial<typeof others>),
    ...(designation.trim() !== before.designation ? { designation: designation.trim() || null } : {}),
    ...(manager?.id !== before.manager?.id ? { managerId: manager?.id ?? null } : {}),
  };
}

/** The changes that are entered already for a later day, the earliest first. */
export const laterChanges = ({ job, from: day }: Pick<JobForm, 'job' | 'from'>): string[] => job.lines.flatMap(({ from }) => (from && from > day ? [formatDay(from)] : [])).reverse();

type Problems = Record<string, string>;
/** `firstDay`: the first one that can still change (useHrFirstDay). */
const isBefore = (day: string, firstDay: string) => (day < firstDay ? `Choose ${formatDay(firstDay)} or later.` : null);

export function jobProblems({ from, reason }: Pick<JobForm, 'from' | 'reason'>, firstDay: string): Problems {
  const day = isBefore(from, firstDay);
  return { ...(day ? { from: day } : {}), ...(reason.trim() ? {} : { reason: 'Write why. The reason stands in the job history.' }) };
}

export type LastDayForm = { job: EmployeeJob; day: string; kind: LeavingKind | ''; reason: string };
export const lastDayFormOf = (job: EmployeeJob): LastDayForm => ({ job, day: job.lastDay?.day ?? '', kind: job.lastDay?.kind ?? '', reason: '' });
export const lastDayNeedsReason = ({ job, kind }: LastDayForm) => job.lastDay !== null || kind === 'OTHER' || kind === 'DISMISSED';

/** The day that is saved already may always be confirmed. */
export function lastDayProblems(form: LastDayForm, firstDay: string): Problems {
  const { job: { lastDay: old }, day, kind, reason } = form;
  const wrongDay = !day ? 'Choose the last working day.' : day === old?.day ? null : isBefore(day, firstDay);
  return {
    ...(wrongDay ? { day: wrongDay } : {}),
    ...(kind ? {} : { kind: 'Choose how the job ends.' }),
    ...(lastDayNeedsReason(form) && !reason.trim() ? { reason: old ? 'Write why it changes.' : 'Write what happened.' } : {}),
  };
}

export type JoiningDayForm = { job: EmployeeJob; day: string; reason: string };
export function joiningDayProblems({ job, day, reason }: JoiningDayForm): Problems {
  const wrongDay = !day ? 'Choose the joining day.' : day === job.joiningDay ? 'This is the joining day already.' : null;
  return { ...(wrongDay ? { day: wrongDay } : {}), ...(reason.trim() ? {} : { reason: 'Write why it changes.' }) };
}
