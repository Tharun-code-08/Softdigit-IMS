import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { Person } from './use-attendance';
import { useHrSettings } from './use-hr-settings';
import type { Decider, LeaveStatus, LeaveStep, RecordAs } from './use-leave-requests';

/** Permission to be away for some of a shift. Times are HH:MM by the clocks of the company. */

export type PermissionTimes = { date: string; from: string; to: string };
export type OverChoice = 'UNPAID' | 'HALF_DAY_LEAVE';
/** What a permission takes. */
export type PermissionCount = {
  /** Without the rest. */
  minutes: number;
  /** Of the month, without this one and with it. */
  used: number;
  usedAfter: number;
  perMonth: number;
  longestMinutes: number;
  /** Null within both limits. `halfDay` null: half a day of leave cannot stand for it. Its `decides`: leave can go to somebody else. */
  over: {
    why: 'TOO_LONG' | 'MONTH_USED'; minutes: number; choice: OverChoice;
    halfDay: { typeId: string; shortName: string; left: number | null; part: 'FIRST' | 'SECOND'; unpaidDays: number; decides?: PermissionCount['decides'] } | null;
  } | null;
  decides: Decider | null;
};
export type Permission = PermissionTimes & { id: string; status: LeaveStatus; count: PermissionCount; waitingFor: Decider | null };
export type PermissionRow = Person & { used: number; left: number; requests: Permission[] };
export type PermissionStep = Omit<LeaveStep, 'before'> & { before: (PermissionTimes & { minutes: number; unpaidMinutes: number }) | null };
export type PermissionDetail = Permission & {
  person: Person;
  reason: string;
  /** Goes up with every change. Sent back, it tells the server which one this page has seen. */
  version: number;
  canChange: boolean;
  /** It waits, and whoever is signed in cannot decide about it: only the Owner can. */
  onlyOwner: boolean;
  /** Days before it stay as they are. */
  firstOpenDay: string;
  /** Oldest first. */
  steps: PermissionStep[];
};

const ALL = ['hr-permission'] as const;
const PATH = '/hr-permission';

/** Whether the company has permission: only then the server sends its settings. */
export function useHasPermission(enabled = true): boolean {
  return useHrSettings(enabled).data?.some(({ key }) => key === 'PERMISSION_LIMITS') ?? false;
}

/** Everybody who works here in the month, page by page. */
export function usePermissionMonth(asked: { month: string; shopId?: string }) {
  const query = useInfiniteQuery({
    queryKey: [...ALL, 'month', asked],
    queryFn: async ({ pageParam }) => {
      const res = await api.get(PATH, { params: { ...asked, cursor: pageParam } });
      return { data: (res.data.data ?? []) as PermissionRow[], nextCursor: (res.data.meta as { nextCursor?: string | null } | undefined)?.nextCursor };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  // A failed refresh keeps the page, with the window that is open on it. The same below.
  return { ...query, data: query.data?.pages.flatMap((page) => page.data), isError: query.isLoadingError };
}

export function usePermission(id: string) {
  const query = useQuery({ queryKey: [...ALL, 'one', id], queryFn: async () => apiData(await api.get(`${PATH}/${id}`)) as PermissionDetail });
  return { ...query, isError: query.isLoadingError };
}

/** Permission changes the result of a day, and half a day of leave can stand for it. */
const RELOADED = [...ALL, 'attendance', 'hr-history', 'hr-leave'];
function usePermissionMutation<Input, Result>(mutationFn: (input: Input) => Promise<Result>, changes: (input: Input) => boolean = () => true) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: (_answer, _error, input) => {
      if (changes(input)) for (const root of RELOADED) void qc.invalidateQueries({ queryKey: [root] });
    },
  });
}

/** With `preview` nothing is saved, and `key` and `reason` are not needed. */
export type RecordPermissionInput = PermissionTimes & { employeeId: string; as: RecordAs; over?: OverChoice; preview: boolean; key?: string; reason?: string };
export const useRecordPermission = () =>
  usePermissionMutation(async (input: RecordPermissionInput) => apiData(await api.post(PATH, input)) as { id: string | null; count: PermissionCount }, ({ preview }) => !preview);

type Opened = { id: string; version: number };
export const useChangePermission = () =>
  usePermissionMutation(async ({ id, ...change }: Opened & PermissionTimes & { preview: boolean; reason?: string }) => apiData(await api.post(`${PATH}/${id}/change`, change)) as PermissionCount, ({ preview }) => !preview);

export const useCancelPermission = () =>
  usePermissionMutation(async ({ id, ...rest }: Opened & { reason: string }) => apiData(await api.post(`${PATH}/${id}/cancel`, rest)) as { ok: true });
