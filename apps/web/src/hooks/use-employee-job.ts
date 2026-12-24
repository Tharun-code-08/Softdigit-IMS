import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';

/** The job of one person, with every change and its start day. Days are YYYY-MM-DD in the company's time zone. */
export type JobRef = { id: string; name: string };
export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';
export type LegalGroup = 'MANAGER' | 'SUPERVISOR' | 'WORKER' | 'TRAVELLING';
export type JobFacts = {
  shop: JobRef | null;
  department: JobRef | null;
  designation: string | null;
  manager: (JobRef & { employeeCode: string }) | null;
  employmentType: EmploymentType;
  legalGroup: LegalGroup | null;
  apprentice: boolean;
};
export type JobField = keyof JobFacts;
export const JOB_FIELDS: readonly JobField[] = ['shop', 'department', 'designation', 'manager', 'employmentType', 'legalGroup', 'apprentice'];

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
  leads: JobRef[];
  /** False without the right, and on one's own record. */
  canChange: boolean;
};

export type JobChange = {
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
type WithVersion<T> = T & { version: number };

const keyOf = (employeeId: string) => ['employees', 'job', employeeId] as const;

/** Switched off for this company, or a server that does not have it yet. Locked is neither: that is thrown. */
const isOff = (error: unknown) => getApiErrorCode(error) === 'NOT_SWITCHED_ON' || (error as { response?: { status?: number } } | null)?.response?.status === 404;

/** Null while the company has no job histories. Needs `employee:write`. */
export function useEmployeeJob(employeeId: string, enabled = true) {
  const query = useQuery({
    queryKey: keyOf(employeeId),
    queryFn: async () => {
      try {
        return apiData(await api.get(`/employees/${employeeId}/job`)) as EmployeeJob;
      } catch (error) {
        if (isOff(error)) return null;
        throw error;
      }
    },
    enabled: enabled && !!employeeId,
  });
  // A failed refresh keeps what is shown, and the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

/** The shops somebody can be moved to. Not the shop list of the site, which not everybody who keeps the records may open. */
export function useJobShops() {
  return useQuery({
    queryKey: ['employees', 'shops'],
    queryFn: async () => (apiData(await api.get('/employees/shops')) as { id: string; shopName: string }[]).map(({ id, shopName }): JobRef => ({ id, name: shopName })),
    staleTime: 60_000,
  });
}

function useJobMutation<Input>(employeeId: string, path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Input) => apiData(await api.post(`/employees/${employeeId}/${path}`, input)) as EmployeeJob,
    onSuccess: (job) => {
      qc.setQueryData(keyOf(employeeId), job);
      // The record, the lists, payroll, the roster, the login and the way of checking in all follow the job. The manager of
      // one person is the team of another.
      for (const root of ['employees', 'payroll', 'roster', 'check-in-rules', 'staff-logins', 'hr-history']) void qc.invalidateQueries({ queryKey: [root] });
    },
    // It may have been refused because the page is out of date.
    onError: () => void qc.invalidateQueries({ queryKey: keyOf(employeeId) }),
  });
}

export const useChangeJob = (employeeId: string) => useJobMutation<WithVersion<JobChange>>(employeeId, 'job');
/** Takes back everything that was to start on that day. */
export const useTakeBackJobChange = (employeeId: string) => useJobMutation<WithVersion<{ from: string }>>(employeeId, 'job/take-back');
export const useChangeJoiningDay = (employeeId: string) => useJobMutation<WithVersion<{ day: string; reason: string }>>(employeeId, 'joining-day');
export const useSetLastDay = (employeeId: string) => useJobMutation<WithVersion<{ day: string; kind: LeavingKind; reason?: string }>>(employeeId, 'last-day');
export const useTakeBackLastDay = (employeeId: string) => useJobMutation<WithVersion<{ reason: string }>>(employeeId, 'last-day/take-back');
