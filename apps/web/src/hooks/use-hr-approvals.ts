import { useEffect, useRef } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { AskedCorrection, Day, DayLeave, HandHalves, Person, Results } from './use-attendance';
import type { Decider, LeaveCount, LeavePart } from './use-leave-requests';
import type { ExtraPart, ExtraTime, HolidayWork, MadeBy } from './use-hr-extra';

/** What waits for HR about attendance and leave, and what was decided. The other approvals of the site are in use-approvals. */

/** In the order of the page. The lines of a day are all of one kind. NOTICE: does not agree to the privacy notice, and checks in by phone. */
export const APPROVAL_KINDS = ['CORRECTION', 'CHECK_IN', 'CHECK_OUT', 'DAY', 'EXTRA_TIME', 'HOLIDAY_WORK', 'LEAVE', 'PERMISSION', 'AFTER_LOCK', 'NEW_PHONE', 'NOTICE'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

/** `days`: what it takes now. Of one that is rejected: what it would have taken. */
export type AskedLeave = Pick<LeaveCount, 'days' | 'unpaidDays'> & { type: DayLeave['type']; from: string; to: string; part: LeavePart; reason: string };

/** The same of permission, in minutes. */
export type AskedPermission = { date: string; from: string; to: string; minutes: number; unpaidMinutes: number; reason: string };

export type Approval = Person & {
  id: string;
  kind: ApprovalKind;
  /** Null for a phone and for NOTICE. Of LEAVE the first day. */
  date: string | null;
  since: string;
  /** The person signed in cannot decide about it, only the Owner can. */
  onlyOwner: boolean;
  /** Why it is decided by itself. TOO_OLD: a request that can only be rejected. MONTH_CLOSED: the same until the month is open again. */
  alone: 'TWO_TIMES' | 'FORGOTTEN_OFTEN' | 'TOO_OLD' | 'MONTH_CLOSED' | null;
  /** CHECK_OUT: which forgotten check-out of the month it is. */
  forgotten: number;
  /** Null for LEAVE, for a phone, for NOTICE, and for a day that is too old. */
  day: Day | null;
  /** CHECK_IN: which one of the day. */
  punchId: string | null;
  request: AskedCorrection | null;
  /** LEAVE. `noticeUntil`: the last working day, while the person is in their notice period. */
  leave: (AskedLeave & Pick<LeaveCount, 'balance'> & { noticeUntil: string | null }) | null;
  /** PERMISSION. `used`: how many of the month there are already. An older server sends nothing. */
  permission?: (AskedPermission & { used: number; perMonth: number; noticeUntil: string | null }) | null;
  /** CORRECTION, LEAVE and PERMISSION: who has it. */
  waitingFor: Decider | null;
  /** `old`: the phone in use until now, which a yes signs out. A name is null when the app did not tell it. */
  phone: { id: string; name: string | null; firstSeenAt: string; old: { name: string | null } | null } | null;
  /** EXTRA_TIME and HOLIDAY_WORK. An older server sends neither. */
  extra?: ExtraTime | null;
  holidayWork?: HolidayWork | null;
};

export type Decided = Person & {
  id: string;
  kind: ApprovalKind;
  date: string | null;
  decision: 'APPROVED' | 'REJECTED' | 'ACCEPTED' | 'CONFIRMED' | 'CORRECTED' | 'KEPT' | 'SIGNED_OUT' | 'DOUBLE_PAY' | 'OTHER_DAY';
  at: string;
  by: string | null;
  comment: string | null;
  request: AskedCorrection | null;
  leave: AskedLeave | null;
  permission?: AskedPermission | null;
  punch: { kind: 'IN' | 'OUT'; time: string } | null;
  /** CHECK_OUT: the confirmed time. DAY: the times HR typed. */
  times: { checkIn: string | null; checkOut: string | null } | null;
  result: HandHalves | null;
  phoneName: string | null;
  extra?: { part: ExtraPart; found: number; minutes: number } | null;
  holidayWork?: { otherDay: string | null; madeBy: MadeBy } | null;
};

/** `forOwner`: only what nobody but the Owner can decide. */
export type ApprovalsAsked = { kind?: ApprovalKind; shopId?: string; forOwner?: boolean };
/**
 * `forOwner`: how many of the total only the Owner can decide. For the Owner it is 0 while nobody works for HR. `withManagers`:
 * how many requests a manager has to answer; they are not in the total. `extra`: the company has extra time and work on holidays here.
 */
export type ApprovalCounts = { total: number; kinds: Record<ApprovalKind, number>; forOwner: number; withManagers: number; extra?: boolean };

/** Below `attendance`: whatever changes a day, a phone or the roster reads these again with it. */
const ALL = ['attendance', 'approvals'] as const;
const PAGE = 60;
const MOST = 100;

/** The number in the menu and at the kinds. Read again every five minutes while the window is in front. */
export function useApprovalCounts({ shopId, forOwner, enabled = true, options }: Omit<ApprovalsAsked, 'kind'> & { enabled?: boolean; /** For a page that never shows an old number. */ options?: object } = {}) {
  return useQuery({
    queryKey: [...ALL, 'counts', shopId ?? '', Boolean(forOwner)],
    queryFn: async () => apiData(await api.get('/hr-approvals/counts', { params: { shopId, ...onlyOwners(forOwner) } })) as ApprovalCounts,
    enabled,
    refetchInterval: 5 * 60_000,
    ...options,
  });
}
const onlyOwners = (forOwner?: boolean) => (forOwner ? { forOwner: true } : {});

/** Old enough to be from before the numbers, and not from the same reading. */
const OLDER_BY = 5_000;

type Listed = InfiniteData<{ data: unknown[]; nextCursor?: string | null }>;

/** Read at nearly the same time, and still something was decided or sent in between. Only a list that is loaded to its end can tell. */
function isOtherNumber(tab: unknown, kind: ApprovalKind | '', list: Listed | undefined, { kinds, total, withManagers }: ApprovalCounts): boolean {
  // Nobody counts what managers have by its kind.
  if (!list || list.pages.at(-1)?.nextCursor || (tab === 'MANAGERS' && kind)) return false;
  return list.pages.reduce((sum, { data }) => sum + data.length, 0) !== (tab === 'MANAGERS' ? withManagers : kind ? kinds[kind] : total);
}
/** The lists of what is not decided yet. */
const isOpenList = ([, , tab]: readonly unknown[]) => tab === 'WAITING' || tab === 'MANAGERS';

/** The numbers are read by the clock and the list is not. So a list from before a new number is read again, and the two agree. "Load more" makes a list look new, and its first lines are as old as before. */
export function useListAsCounted({ data, dataUpdatedAt }: Pick<ReturnType<typeof useApprovalCounts>, 'data' | 'dataUpdatedAt'>) {
  const qc = useQueryClient();
  // Numbers that did not change stay the same object.
  const before = useRef(data);
  useEffect(() => {
    if (data && before.current && data !== before.current) {
      void qc.invalidateQueries({ queryKey: ALL, predicate: ({ state, queryKey }) => isOpenList(queryKey) && Boolean(state.fetchMeta?.fetchMore) });
      void qc.invalidateQueries({
        queryKey: ALL,
        predicate: ({ state, queryKey }) => isOpenList(queryKey)
          && (state.dataUpdatedAt < dataUpdatedAt - OLDER_BY || isOtherNumber(queryKey[2], queryKey[3] as ApprovalKind | '', state.data as Listed | undefined, data)),
      }, { cancelRefetch: false });
    }
    before.current = data;
  }, [qc, data, dataUpdatedAt]);
}

/** The other way round: for another kind the list is new and the numbers are not. */
export function useCountsAsListed({ dataUpdatedAt }: { dataUpdatedAt: number }) {
  const qc = useQueryClient();
  useEffect(() => {
    if (dataUpdatedAt) void qc.invalidateQueries({ queryKey: [...ALL, 'counts'], predicate: ({ state }) => state.dataUpdatedAt < dataUpdatedAt - OLDER_BY }, { cancelRefetch: false });
  }, [qc, dataUpdatedAt]);
}

/** MANAGERS: what a manager has to answer. HR can decide it in their place. */
type Tab = 'WAITING' | 'MANAGERS' | 'DECIDED';
type LineOf<T extends Tab> = T extends 'DECIDED' ? Decided : Approval;

async function readPage<T extends Tab>(tab: T, { kind, shopId, forOwner }: ApprovalsAsked, take: number, cursor?: string) {
  const res = await api.get('/hr-approvals', { params: { tab, kind, shopId, ...onlyOwners(forOwner), take, cursor } });
  return { data: (res.data.data ?? []) as LineOf<T>[], nextCursor: (res.data.meta as { nextCursor?: string | null } | undefined)?.nextCursor };
}

/** WAITING and MANAGERS: who waits longest first. DECIDED: the last 30 days, newest first. */
export function useApprovals<T extends Tab>(tab: T, asked: ApprovalsAsked) {
  const query = useInfiniteQuery({
    queryKey: [...ALL, tab, asked.kind ?? '', asked.shopId ?? '', Boolean(asked.forOwner)],
    queryFn: ({ pageParam }) => readPage(tab, asked, PAGE, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return {
    ...query,
    data: query.data?.pages.flatMap((page) => page.data),
    // Only a first load that failed: a failed "load more" keeps the lines on screen.
    isError: query.isLoadingError,
  };
}

/** Every line, for an export. */
export async function fetchApprovals<T extends Tab>(tab: T, asked: ApprovalsAsked): Promise<LineOf<T>[]> {
  const lines: LineOf<T>[] = [];
  let cursor: string | undefined;
  do {
    const page = await readPage(tab, asked, MOST, cursor);
    lines.push(...page.data);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return lines;
}

/** The comment is needed to reject, and the person reads it. */
export type DecideRequestsInput = { ids: string[]; decision: 'APPROVED' | 'REJECTED'; comment?: string };

/** An answer is no promise that it was done: each of its lines says so. */
export function useDecideRequests() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: DecideRequestsInput) => apiData(await api.post('/hr-approvals/corrections/decide', input)) as Results,
    // Also after a refusal: then somebody else has often decided.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['hr-history'] });
    },
  });
}
