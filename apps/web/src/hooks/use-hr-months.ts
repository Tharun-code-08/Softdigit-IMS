import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { DayRef, HandResult, HalfResult, Person } from './use-attendance';
import { useHrSettings } from './use-hr-settings';

/** Closing a month. A month is YYYY-MM. */

export const OPEN_KINDS = ['REQUEST', 'CHECK_IN', 'NEW_PHONE', 'CHECK_OUT', 'DAY', 'EXTRA_TIME', 'HOLIDAY_WORK'] as const;
export type OpenKind = (typeof OPEN_KINDS)[number];
type WhyNot = { code: string; text: string };
export type ClosingMonth = {
  month: string;
  /** PAID: closed, and its own pay run has paid somebody. */
  status: 'OPEN' | 'LOCKED' | 'PAID';
  /** Sent back when the month is opened again. */
  version: number | null;
  lockedAt: string | null;
  lockedBy: string | null;
  people: number | null;
  closedAlone: number;
  run: 'DRAFT' | 'REVIEW' | 'APPROVED' | 'PAID' | null;
  /** Null: it can be closed once nothing is open in it, or opened again. */
  whyNotLock: WhyNot | null;
  whyNotReopen: WhyNot | null;
  /** Whether paid days of it can be changed, also when a later payroll has paid it. An older server leaves it out. */
  canChangePaidDays?: boolean;
  /** Of a closed month: who has days in it that are not closed, such as somebody who was added late. */
  notClosed: string | null;
};
/** Something to settle before a month can be closed. `requestId`: of a request for leave or permission. */
export type OpenLine = DayRef & { name: string; employeeCode: string; code: OpenKind; about: 'CORRECTION' | 'LEAVE' | 'PERMISSION' | null; requestId: string | null; state: string | null };
export type OpenLines = { counts: Partial<Record<OpenKind, number>>; lines: OpenLine[]; nextCursor: number | null };

export type PaidDay = { id: string; date: string; first: HandResult; second: HandResult; reason: string; at: string; by: string | null };
/** Half a day is 0.5, and everything else is minutes. */
export type ClosedPerson = Person & {
  sums: { days: Record<HalfResult, number>; withoutAttendance: number; worked: number; normal: number; extra: number; permission: number; overLimit: number; missed: number; holidaysWorked: number; daysWorked: number };
  leave: { typeId: string; name: string; shortName: string; credited: number; taken: number; left: number }[];
  closedAlone: boolean;
  /** What HR changed after the month was paid. */
  paidDays: PaidDay[];
};

const ALL = ['hr-months'] as const;
const PATH = '/hr-months';

/** Whether the company closes its months: only then the server sends the setting. */
export function useClosesMonths(enabled = true): boolean {
  return useHrSettings(enabled).data?.some(({ key }) => key === 'CLOSE_FROM') ?? false;
}

export function useClosingMonths(enabled = true) {
  // Whatever is settled on another page changes these answers, so they are read anew each time the page is opened. The same below.
  const query = useQuery({ enabled, refetchOnMount: 'always', queryKey: [...ALL, 'list'], queryFn: async () => apiData(await api.get(PATH)) as ClosingMonth[] });
  // A failed refresh keeps the page, with the window that is open on it. The same below.
  return { ...query, isError: query.isLoadingError };
}

export function useOpenLines({ month, ...filters }: { month: string; kind?: OpenKind; shopId?: string }, enabled: boolean) {
  const query = useInfiniteQuery({
    refetchOnMount: 'always',
    queryKey: [...ALL, 'open', month, filters],
    queryFn: async ({ pageParam }) => apiData(await api.get(`${PATH}/${month}/open`, { params: { ...filters, cursor: pageParam } })) as OpenLines,
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  });
  const pages = query.data?.pages;
  return { ...query, data: pages && { counts: pages[0].counts, lines: pages.flatMap(({ lines }) => lines) }, isError: query.isLoadingError };
}

export function useClosedPeople({ month, shopId }: { month: string; shopId?: string }, enabled: boolean) {
  const query = useQuery({ queryKey: [...ALL, 'people', month, shopId], queryFn: async () => apiData(await api.get(`${PATH}/${month}/people`, { params: { shopId } })) as ClosedPerson[], enabled });
  return { ...query, isError: query.isLoadingError };
}

/** A closed month changes what can be done with every day, leave and permission. */
const RELOADED = [...ALL, 'attendance', 'hr-history', 'hr-leave', 'hr-permission', 'hr-settings'];
function useMonthMutation<Input, Result>(mutationFn: (input: Input) => Promise<Result>, changes: (input: Input) => boolean = () => true) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: (_answer, _error, input) => {
      if (changes(input)) for (const root of RELOADED) void qc.invalidateQueries({ queryKey: [root] });
    },
  });
}

/** `key`: made once for each press, so sending it twice closes once. */
export const useLockMonth = () => useMonthMutation(async ({ month, key }: { month: string; key: string }) => apiData(await api.post(`${PATH}/${month}/lock`, { key })) as ClosingMonth);
export const useReopenMonth = () => useMonthMutation(async ({ month, ...rest }: { month: string; version: number; reason: string }) => apiData(await api.post(`${PATH}/${month}/reopen`, rest)) as ClosingMonth);
/** `unsettled`: how the days count that nobody settled. The server asks for it with DAYS_NOT_SETTLED. */
export const useLockPerson = () => useMonthMutation(async ({ employeeId, ...rest }: { employeeId: string; key: string; unsettled?: HandResult }) => apiData(await api.post(`${PATH}/people/${employeeId}/lock`, rest)) as { months: string[] });
export const useReopenPerson = () => useMonthMutation(async ({ employeeId, reason }: { employeeId: string; reason: string }) => apiData(await api.post(`${PATH}/people/${employeeId}/reopen`, { reason })) as { ok: true });

export const useKeepLockedDay = () => useMonthMutation(async (day: DayRef & { reason: string }) => apiData(await api.post(`${PATH}/days/keep`, day)) as { ok: true });

/** What the pay reads of a day, of which the page shows only a part. */
export type PayDay = { unpaidHalves: number; absentHalves: number; normalMinutes: number };
/** With `preview` nothing is saved, and `reason` is not needed. */
export const useChangePaidDay = () =>
  useMonthMutation(async (input: DayRef & { /** Left out: the half stays as it is. */ first?: HandResult; second?: HandResult; reason?: string; preview: boolean }) => apiData(await api.post(`${PATH}/paid-days`, input)) as { before: PayDay; after: PayDay }, ({ preview }) => !preview);
export const useTakeBackPaidDay = () => useMonthMutation(async ({ id, reason }: { id: string; reason: string }) => apiData(await api.post(`${PATH}/paid-days/${id}/take-back`, { reason })) as { ok: true });
