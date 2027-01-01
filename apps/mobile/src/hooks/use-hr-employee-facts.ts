import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useStaffLogin } from '@/hooks/use-hr-logins';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { companyToday } from '@/lib/hr/clock';
import type { Employee } from '@/lib/hr/employee-types';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { KnownOfJob } from '@/lib/hr/job-text';
import type { RunOfMonth } from '@/lib/hr/job-types';
import { isStillToCome, ownRunsFrom } from '@/lib/hr/pay-hidden';
import type { AccountsOfPerson, PayStart } from '@/lib/hr/pay-types';
import { isSwitchedOff } from '@/lib/hr/switched-off';

/** What a staff record has to know of payroll and of the privacy notice. */

const FRESH_FOR = 5_000;
const NOW_AND_THEN = 5 * 60_000;

/** The company does not have the new payroll, or the server does not know it yet. */
const hasNoNewPayroll = (error: unknown) => isSwitchedOff(error) || describeError(error).code === 'PAYROLL_OFF';

/** Null in a company without the new payroll. Needs `payroll:read`. */
export function usePayStart(enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.payStart,
    enabled,
    staleTime: NOW_AND_THEN,
    queryFn: async (): Promise<PayStart | null> => {
      try {
        const { firstMonth } = unwrapData<PayStart>((await api.get('/payroll/setup')).data);
        return { firstMonth };
      } catch (error) {
        if (hasNoNewPayroll(error)) return null;
        throw error;
      }
    },
  });
}

/** Where the salary of a person goes, in a company with the new payroll, else null. Needs `payroll:read` and `employee:private`. */
export function useAccountsOfPerson(employeeId: string, enabled: boolean) {
  const hasNewPayroll = usePayStart(enabled).data != null;
  return useQuery({
    queryKey: hrKeys.accountsOfPerson(employeeId),
    enabled: enabled && hasNewPayroll,
    staleTime: FRESH_FOR,
    queryFn: async (): Promise<AccountsOfPerson | null> => {
      try {
        // No number of an account is kept for this.
        const { changes } = unwrapData<AccountsOfPerson>((await api.get(`/payroll/employees/${encodeURIComponent(employeeId)}/bank-accounts`)).data);
        return { changes: changes?.map(({ refused }) => ({ refused })) };
      } catch (error) {
        if (hasNoNewPayroll(error)) return null;
        throw error;
      }
    },
  });
}

const readRun = ({ periodYear, periodMonth, status, type, lastDay, people, method }: RunOfMonth): RunOfMonth => ({ periodYear, periodMonth, status, type, lastDay, people, method });
/** The payroll runs by month. ALL: also leaver and extra runs, which only a company with the new payroll has. */
export function useRunsOfMonths(kind: 'MONTHLY' | 'ALL', enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.runsOfMonths(kind),
    enabled,
    staleTime: FRESH_FOR,
    queryFn: async () => unwrapData<RunOfMonth[]>((await api.get('/payroll/runs', { params: kind === 'ALL' ? { types: 'ALL' } : undefined })).data).map(readRun),
  });
}

/** What the windows of a job tell before a save besides the job itself: which months are paid, and what kind of login there is. */
export function useKnownOfJob({ id, name, isActive }: Employee, today: string): Omit<KnownOfJob, 'job'> & { allRuns: RunOfMonth[] | undefined } {
  const maySeeRuns = useHrRights().holds('payroll:read');
  const runs = useRunsOfMonths('MONTHLY', maySeeRuns);
  const allRuns = useRunsOfMonths('ALL', usePayStart(maySeeRuns).data?.firstMonth != null);
  const login = useStaffLogin(id);
  const attendance = useHrAttendanceOn();
  return { name, today, isArchived: !isActive, runs: runs.data, login: login.data?.state, hasAttendance: attendance.data === true, allRuns: allRuns.data };
}

/** From which month on the Owner has runs of their own for people whose pay is hidden. Null: not yet, so nothing pays them. */
export function useOwnRunsFrom(): string | null {
  const today = companyToday();
  const firstMonth = usePayStart(true).data?.firstMonth ?? null;
  const runs = useRunsOfMonths('ALL', isStillToCome(firstMonth, today));
  return ownRunsFrom(firstMonth, today, runs.data);
}

/** Whether an entry in the books holds the pay of somebody. Only the Owner may ask. */
export function usePayInBooks(employeeId: string, enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.payInBooks(employeeId),
    enabled,
    queryFn: async () => unwrapData<{ inBooks: boolean }>((await api.get(`/employees/${encodeURIComponent(employeeId)}/pay-hidden`)).data).inBooks,
  });
}

/** `available`: the company has the privacy notice. `bankYesNeeded`: a new bank account needs the yes of the person now. */
export function useNoticeOn(enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.noticeOn,
    enabled,
    staleTime: NOW_AND_THEN,
    queryFn: async () => {
      try {
        const { available, bankYesNeeded } = unwrapData<{ available: boolean; bankYesNeeded?: boolean }>((await api.get('/hr-notice/available')).data);
        return { available, bankYesNeeded: bankYesNeeded === true };
      } catch (error) {
        if (isSwitchedOff(error)) return { available: false, bankYesNeeded: false };
        throw error;
      }
    },
  });
}

/** Whether somebody has said yes to the bank text of the privacy notice. */
export function useBankYes(employeeId: string, enabled: boolean) {
  return useQuery({
    queryKey: hrKeys.bankYesOf(employeeId),
    enabled,
    staleTime: FRESH_FOR,
    queryFn: async () => unwrapData<{ bank: string | null }>((await api.get(`/hr-notice/people/${encodeURIComponent(employeeId)}`)).data).bank === 'YES',
  });
}
