import type { EmployeeJob, JobLine, LastDay } from '@/lib/hr/job-types';

/** A made-up job for the tests. It is 24 December 2026 in the company. */
export const jobLine = (from: string | null, state: JobLine['state'], patch: Partial<JobLine> = {}): JobLine => ({
  from, state, changed: from ? ['designation'] : [], shop: null, department: null, designation: 'Cashier', manager: null, employmentType: 'FULL_TIME', legalGroup: null, apprentice: false, reason: null, by: null, at: null, ...patch,
});
export const jobOf = (patch: Partial<EmployeeJob> = {}): EmployeeJob => ({
  version: 1, joiningDay: '2025-09-01', lines: [jobLine('2027-02-01', 'COMING'), jobLine('2026-04-01', 'CURRENT'), jobLine(null, 'PAST')], lastDay: null, leads: [], hrLogin: null, canChange: true, ...patch,
});
export const leftOn = (day: string, patch: Partial<LastDay> = {}): LastDay => ({ day, kind: 'RESIGNED', reason: null, by: 'Meena', at: '2026-12-01T06:00:00.000Z', loginSendsUntil: null, loginClosedAt: null, ...patch });
