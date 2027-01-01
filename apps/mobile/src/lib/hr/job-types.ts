import type { EmploymentType } from '@/lib/hr/employee-types';
import type { Named } from '@/lib/hr/home-types';
import type { PersonRef } from '@/lib/hr/people';
import type { RunType } from '@/lib/hr/payroll-format';

/**
 * The job of one person, with every change and its start day, as the server sends it (the website's hooks/use-employee-job).
 * Days are YYYY-MM-DD in the company's time zone.
 */
export type LegalGroup = 'MANAGER' | 'SUPERVISOR' | 'WORKER' | 'TRAVELLING';
export type JobFacts = {
  shop: Named | null;
  department: Named | null;
  designation: string | null;
  manager: PersonRef | null;
  employmentType: EmploymentType;
  legalGroup: LegalGroup | null;
  apprentice: boolean;
};
export type JobField = keyof JobFacts;

export type JobLine = JobFacts & {
  /** Null for the first line, which holds from the joining day. */
  from: string | null;
  /** CURRENT: what holds today. For somebody who has not started yet the joining day counts, and the last day for somebody who has left. */
  state: 'PAST' | 'CURRENT' | 'COMING';
  /** What this line changed itself. The rest it has from the line before it. */
  changed: JobField[];
  reason: string | null;
  by: string | null;
  /** A moment, not a day. */
  at: string | null;
};
export type LeavingKind = 'RESIGNED' | 'DISMISSED' | 'RETRENCHED' | 'CONTRACT_ENDED' | 'RETIRED' | 'DIED' | 'OTHER';
export type LastDay = {
  day: string;
  kind: LeavingKind;
  reason: string | null;
  /** Null for a day from before there was a job history. */
  by: string | null;
  at: string;
  /** Until the end of this day the phone may still send the check-ins that wait on it. Null without an open login of the phone app. */
  loginSendsUntil: string | null;
  /** When the server closed the login because of this day. */
  loginClosedAt: string | null;
};
export type EmployeeJob = {
  /** Goes with every change, so that nobody writes over what somebody else has saved in the meantime. */
  version: number;
  joiningDay: string | null;
  /** Newest first. */
  lines: JobLine[];
  lastDay: LastDay | null;
  /** People who work here and report to this person today. */
  leads: Named[];
  /** A login of this person that works only for HR: open, or closed with the last day. The state of the phone app's login does not tell it. */
  hrLogin: 'OPEN' | 'CLOSED' | null;
  /** False without the right, and on one's own record. */
  canChange: boolean;
};

/** What a job has to know of the payroll runs: which months are paid, and the leaver runs of the person. */
export type RunOfMonth = {
  periodYear: number;
  periodMonth: number;
  status: 'DRAFT' | 'REVIEW' | 'APPROVED' | 'PAID';
  type?: RunType;
  lastDay?: string | null;
  people?: Named[];
  /** FULL: a run of the new payroll. */
  method?: string;
};
