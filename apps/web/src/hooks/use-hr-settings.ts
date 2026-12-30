import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** The value of a setting from a day on. `text` is the value in words, made by the server. */
export type HrSettingLine = {
  /** Null: the start value, which holds until somebody sets another one. */
  id: string | null;
  value: unknown;
  text: string;
  from: string | null;
  by: string | null;
  reason: string | null;
};
export type HrSettingKey =
  | 'NEW_PHONE' | 'HR_CONTACT' | 'FORGOTTEN_CHECK_OUT' | 'CORRECTION_DAYS' | 'FACE_CHECK'
  | 'LEAVE_YEAR_START' | 'LEAVE_FROM' | 'NOT_ENOUGH_LEAVE' | 'DECIDES_LEAVE' | 'DECIDES_CORRECTION' | 'DECIDES_PERMISSION' | 'PERMISSION_LIMITS' | 'UNANSWERED' | 'CLOSE_FROM' | 'DAYS_FROM' | 'ONE_DAY_PAY' | 'CUT_LATE' | 'PAY_DAY' | 'PAYROLL_APPROVAL';
/** After how many days without an answer: a reminder, HR gets the request, and the Owner is told. */
export type UnansweredDays = { remind: number; toHr: number; tellOwner: number };
/** How long one permission can be paid, and how many a month. */
export type PermissionLimits = { longestMinutes: number; perMonth: number };
export type HrSettingValue = string | number | boolean | UnansweredDays | PermissionLimits | null;
export type HrSetting = {
  key: HrSettingKey;
  /** Goes up with every change. Sent back, it tells the server which one this page has seen. */
  version: number;
  now: HrSettingLine;
  /** Soonest first. */
  coming: HrSettingLine[];
  /** Newest first. */
  earlier: HrSettingLine[];
  /** NOBODY: something hangs on it, so it cannot change any more. */
  whoMayChange: 'HR' | 'OWNER' | 'NOBODY';
  /** The named person no longer works for HR, so the Owner stands for them. */
  problem: 'CONTACT_NOT_VALID' | null;
};
/** Somebody who can stand for HR. */
export type HrContact = { userId: string; name: string; role: 'OWNER' | 'HR' };

const KEY = ['hr-settings'] as const;
type Refusal = { response?: { data?: { error?: { code?: unknown } } } } | null;
export const refusalCode = (error: unknown) => (error as Refusal)?.response?.data?.error?.code;

/** The settings of HR that this person may see; null while SoftDigit has not switched them on for the company. */
export function useHrSettings(enabled = true) {
  const query = useQuery({
    queryKey: [...KEY, 'list'],
    queryFn: async () => {
      try {
        return apiData(await api.get('/hr-settings')) as HrSetting[];
      } catch (error: unknown) {
        if (refusalCode(error) === 'NOT_SWITCHED_ON') return null;
        throw error;
      }
    },
    enabled,
    staleTime: 60_000,
  });
  // A failed refresh keeps the page, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

/** Whether changes of pay and accounts wait for the Owner today. False while nobody can tell. */
export function useChangesWait(enabled = true): boolean {
  return useHrSettings(enabled).data?.find(({ key }) => key === 'PAYROLL_APPROVAL')?.now.value === 'OWNER_ALL';
}

export function useHrContacts() {
  return useQuery({ queryKey: [...KEY, 'contacts'], queryFn: async () => apiData(await api.get('/hr-settings/contacts')) as HrContact[] });
}

/** Also after a refusal: somebody else may have changed it. */
function useReload() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: KEY });
    void qc.invalidateQueries({ queryKey: ['hr-history'] });
    void qc.invalidateQueries({ queryKey: ['hr-leave'] });
    void qc.invalidateQueries({ queryKey: ['hr-permission'] });
    void qc.invalidateQueries({ queryKey: ['hr-months'] });
    void qc.invalidateQueries({ queryKey: ['hr-faces'] });
    // Pay setup says what is missing, and the runs when salaries are due.
    void qc.invalidateQueries({ queryKey: ['payroll', 'setup'] });
    void qc.invalidateQueries({ queryKey: ['payroll', 'runs'] });
  };
}

export function useSetHrSetting() {
  return useMutation({
    mutationFn: async ({ key, ...change }: { key: HrSettingKey; value: HrSettingValue; from: string; reason: string; version: number }) => {
      await api.post(`/hr-settings/${key}`, change);
    },
    onSettled: useReload(),
  });
}

export function useTakeBackHrSetting() {
  return useMutation({
    mutationFn: async ({ key, id, version }: { key: HrSettingKey; id: string; version: number }) => {
      await api.delete(`/hr-settings/${key}/${id}`, { params: { version } });
    },
    onSettled: useReload(),
  });
}
