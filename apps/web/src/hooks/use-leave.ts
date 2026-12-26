import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { Person } from './use-attendance';
import { fetchTemplate, useCheckFile, useSaveFile, type CheckedFile } from './use-employee-import';
import { isOff, type EmploymentType } from './use-employee-job';

/** Leave types with their rules by date, and what everybody has left. Days on a calendar are YYYY-MM-DD, in the company's time zone. */

export type LeaveKind = 'EARNED' | 'SICK' | 'CASUAL' | 'MATERNITY' | 'DAY_OFF_OWED' | 'UNPAID' | 'OTHER';
export type LeaveCredit = 'YEARLY' | 'MONTHLY' | 'NONE';
export type LeaveRules = {
  credit: LeaveCredit;
  /** A year, whole or half; 0 with NONE. */
  days: number;
  afterMonths: number;
  /** Who starts during the leave year gets all days, or a share for the months that are left. */
  joining: 'ALL' | 'MONTHS_LEFT';
  /** So many days go into the next leave year; null: all of them. */
  carryOver: number | null;
  halfDays: boolean;
  /** Empty: everybody. */
  forWhom: EmploymentType[];
  /** HR records it, and nobody asks for it. */
  onlyHr: boolean;
};
export type LeaveVersion = LeaveRules & {
  id: string;
  /** Null: from any day. */
  validFrom: string | null;
  state: 'PAST' | 'CURRENT' | 'COMING';
  warnings: 'LATER_THAN_LAW'[];
};
export type LeaveType = {
  id: string;
  kind: LeaveKind;
  name: string;
  shortName: string;
  archived: boolean;
  /** Goes up with every change. Sent back, it tells the server which one this page has seen. */
  version: number;
  /** Who works here today and has it. */
  people: number;
  /** What the law gives today; null: it says nothing about this kind. */
  least: { days: number; afterMonths: number; carryOver: number } | null;
  /** Newest first. Of a type that was added for a later day none holds today. */
  versions: LeaveVersion[];
};

export type LeaveBalance = {
  typeId: string;
  name: string;
  shortName: string;
  kind: LeaveKind;
  /** Null: days of this kind are not counted. */
  left: number | null;
  creditedThisYear: number;
  /** Leave after today, which is taken off `left` already. An older server sends nothing. */
  comingLeave?: number;
  /** Null in the first leave year. */
  fromLastYear: number | null;
};
export type BalanceRow = Person & { balances: LeaveBalance[]; noJoiningDay: boolean; /** Days off that are owed and should have been given by now. */ lateDays: number };
export type LeaveLine = {
  /** Null: counted, and not written down yet. */
  id: string | null;
  type: { id: string; name: string; shortName: string };
  day: string;
  days: number;
  kind: 'OPENING' | 'CREDIT' | 'TAKEN' | 'RETURNED' | 'ADJUSTED' | 'CARRIED_OVER' | 'LAPSED' | 'PAID_OUT';
  reason: string | null;
  giveBy: string | null;
  /** Null: the server. */
  by: string | null;
  at: string | null;
  /** The balance of the type after this line. */
  after: number;
  /** The leave behind TAKEN and RETURNED. */
  requestId?: string | null;
};
export type PersonLeave = BalanceRow & {
  /** False for the own record of somebody who is not the Owner, and for support access. */
  canChange: boolean;
  /** Newest first. */
  years: number[];
  /** The one of `lines`. */
  year: { year: number; from: string; to: string };
  /** Null: nothing to enter and nothing to take back, because the person joined later. `days` null: not entered yet. */
  opening: { day: string; days: { typeId: string; days: number | null }[] } | null;
  /** Oldest first. */
  lines: LeaveLine[];
  /** What to put right by hand after the joining day was corrected, in sentences. A type can have more than one. */
  misplaced: { typeId: string; text: string }[];
};

const ALL = ['hr-leave'] as const;
const PATH = '/hr-leave';

/** Whether leave is switched on for this company, and its first day; an older server does not know the address, and then it is off. */
export function useLeaveAvailable(enabled: boolean) {
  const query = useQuery({
    queryKey: [...ALL, 'available'],
    queryFn: async () => {
      try {
        return apiData(await api.get(`${PATH}/available`)) as { available: boolean; from: string | null; yearStart: number };
      } catch (error: unknown) {
        if (isOff(error)) return { available: false, from: null, yearStart: 1 };
        throw error;
      }
    },
    enabled,
    staleTime: 5 * 60_000,
  });
  // A failed refresh keeps the page, with the window that is open on it. The same below.
  return { ...query, isError: query.isLoadingError };
}

/** The first day of leave, for a page that has only a part about it. Null while leave is off or has no first day. */
export function useLeaveFrom(enabled = true): string | null {
  const leave = useLeaveAvailable(enabled).data;
  return leave?.available ? leave.from : null;
}

export function useLeaveTypes() {
  const query = useQuery({ queryKey: [...ALL, 'types'], queryFn: async () => apiData(await api.get(`${PATH}/types`)) as LeaveType[] });
  return { ...query, isError: query.isLoadingError };
}

/** Who works here today or later, by name, page by page. */
export function useLeaveBalances(filters: { shopId?: string; search?: string }) {
  const query = useInfiniteQuery({
    queryKey: [...ALL, 'balances', filters],
    queryFn: async ({ pageParam }) => {
      const res = await api.get(`${PATH}/balances`, { params: { shopId: filters.shopId, search: filters.search || undefined, cursor: pageParam } });
      return { data: (res.data.data ?? []) as BalanceRow[], nextCursor: (res.data.meta as { nextCursor?: string | null } | undefined)?.nextCursor };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return { ...query, data: query.data?.pages.flatMap((page) => page.data), isError: query.isLoadingError };
}

/** Without a year that of today. Another year keeps the old lines on the screen until it is there. */
export function usePersonLeave(employeeId: string, year?: number) {
  const query = useQuery({
    queryKey: [...ALL, 'person', employeeId, year ?? null],
    queryFn: async () => apiData(await api.get(`${PATH}/balances/${employeeId}`, { params: { year } })) as PersonLeave,
    placeholderData: keepPreviousData,
  });
  return { ...query, isError: query.isLoadingError };
}

/** Reads again after a refusal too: it often means that somebody else changed something. `changes`: false for a preview, which changes nothing. */
export function useLeaveMutation<Input, Result>(mutationFn: (input: Input) => Promise<Result>, changes: (input: Input) => boolean = () => true) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: (_answer, _error, input) => {
      if (changes(input)) for (const root of RELOADED) void qc.invalidateQueries({ queryKey: [root] });
    },
  });
}
/** The first balance or leave closes two settings. Leave makes the result of a day, and new days can turn unpaid leave into paid leave. */
const RELOADED = [...ALL, 'hr-permission', 'attendance', 'hr-history', 'hr-settings'];

/** `key`: made once for each type that is added, so sending it twice adds it once. */
export const useAddLeaveType = () =>
  useLeaveMutation(async (type: LeaveRules & Pick<LeaveType, 'kind' | 'name' | 'shortName'> & { key: string; validFrom: string }) => apiData(await api.post(`${PATH}/types`, type)) as LeaveType);

type Opened = { id: string; version: number };
export const useUpdateLeaveType = () =>
  useLeaveMutation(async ({ id, ...change }: Opened & { name?: string; shortName?: string; archived?: boolean }) => apiData(await api.patch(`${PATH}/types/${id}`, change)) as LeaveType);

export const useSetLeaveRules = () =>
  useLeaveMutation(async ({ id, ...rules }: Opened & LeaveRules & { validFrom: string }) => apiData(await api.post(`${PATH}/types/${id}/versions`, rules)) as LeaveType);

export const useTakeBackLeaveRules = () =>
  useLeaveMutation(async ({ id, versionId, version }: Opened & { versionId: string }) => apiData(await api.delete(`${PATH}/types/${id}/versions/${versionId}`, { params: { version } })) as LeaveType);

/** A plus gives days, a minus takes them away. The answer has the leave year of the day. */
type LeaveDays = { typeId: string; days: number; day: string; giveBy?: string; reason: string };
export const useAddLeaveDays = (employeeId: string) =>
  useLeaveMutation(async (line: LeaveDays & { key: string }) => apiData(await api.post(`${PATH}/balances/${employeeId}/lines`, line)) as PersonLeave);

/** `was`: the number that the window showed. */
export const useSetOpening = (employeeId: string) =>
  useLeaveMutation(async (days: { typeId: string; days: number; was: number | null }[]) => apiData(await api.put(`${PATH}/opening/${employeeId}`, { days })) as PersonLeave);

export const fetchOpeningTemplate = () => fetchTemplate(`${PATH}/opening`);
export const useCheckOpening = () => useCheckFile<CheckedFile>(`${PATH}/opening`);
export const useSaveOpening = () => useSaveFile<{ people: number; /** Who had no number before, or another one. */ changed: number }>(`${PATH}/opening`, RELOADED);
