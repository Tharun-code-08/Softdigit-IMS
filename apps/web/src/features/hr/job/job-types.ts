/** The answers of the job addresses, as planned. Days are `YYYY-MM-DD`. */
export type Ref = { id: string; name: string };
export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';
export type LegalGroup = 'MANAGER' | 'SUPERVISOR' | 'WORKER' | 'TRAVELLING';
export type JobFacts = {
  shop: Ref | null;
  department: Ref | null;
  designation: string | null;
  manager: (Ref & { employeeCode: string }) | null;
  employmentType: EmploymentType;
  legalGroup: LegalGroup | null;
  apprentice: boolean;
};
export type JobField = keyof JobFacts;
export const JOB_FIELDS: readonly JobField[] = ['shop', 'department', 'designation', 'manager', 'employmentType', 'legalGroup', 'apprentice'];

export type JobLine = JobFacts & {
  /** Empty for the first line, which holds from the joining day. */
  from: string | null;
  state: 'PAST' | 'CURRENT' | 'COMING';
  /** What this line changed itself. The rest it has from the line before it. */
  changed: JobField[];
  reason: string | null;
  by: string | null;
  at: string | null;
};
export type LeavingKind = 'RESIGNED' | 'DISMISSED' | 'RETRENCHED' | 'CONTRACT_ENDED' | 'RETIRED' | 'DIED' | 'OTHER';
export type LastDay = {
  day: string;
  kind: LeavingKind;
  reason: string | null;
  by: string | null;
  at: string;
  /** Until the end of this day the phone may still send check-ins that wait on it. */
  loginSendsUntil: string | null;
  loginClosedAt: string | null;
};
export type Job = {
  version: number;
  joiningDay: string | null;
  /** Newest first. */
  lines: JobLine[];
  lastDay: LastDay | null;
  /** People who work here and report to this person today. */
  leads: Ref[];
  canChange: boolean;
};

/** Every change sends the version it was opened with, so that nobody writes over what somebody else changed meanwhile. */
export type Opened = { version: number };
export type JobChange = Opened & {
  from: string;
  reason: string;
  shopId?: string | null;
  departmentId?: string | null;
  designation?: string | null;
  managerId?: string | null;
  employmentType?: EmploymentType;
  legalGroup?: LegalGroup | null;
  apprentice?: boolean;
};
export type LastDayEntry = Opened & { day: string; kind: LeavingKind; reason?: string };
/** What the window can choose from. */
export type JobChoices = { shops: Ref[]; departments: Ref[]; managers: (Ref & { employeeCode: string })[] };
