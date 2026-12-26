import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** All days are YYYY-MM-DD and all times HH:MM, in the company's time zone. */

export type RosterShift = { id: string; name: string; starts: string; ends: string };
export type RosterDay = {
  date: string;
  kind: 'NOT_WORKING' | 'SHIFT' | 'OFF' | 'HOLIDAY' | 'NO_SHIFT';
  /** Only for SHIFT. */
  shift: RosterShift | null;
  /** Its name, for HOLIDAY and for a SHIFT on a holiday. */
  holiday: string | null;
  /** Set for this day alone, in place of what the usual shift gives. */
  changed: boolean;
};
export type UsualShift = {
  id: string;
  from: string;
  /** With the times that hold today, or on `from` when that is later. */
  shift: RosterShift;
  /** 0 (Sunday) to 6 (Saturday). */
  weeklyOffs: number[];
};
export type RosterRow = {
  employeeId: string;
  name: string;
  employeeCode: string;
  designation: string | null;
  shop: { id: string; name: string } | null;
  /** The one that holds today. */
  usual: UsualShift | null;
  /** Later ones, soonest first. */
  coming: UsualShift[];
  days: RosterDay[];
};
/** `left`: nothing was changed for them, because they do not work here then. */
export type RosterSaved = { people: number; left: { employeeId: string; name: string }[] };

export type UsualShiftInput = { employeeIds: string[]; shiftId: string; weeklyOffs: number[]; from: string; reason?: string };
export type DayChange = 'SHIFT' | 'OFF' | 'USUAL';
export type RosterDaysInput = { employeeIds: string[]; from: string; to: string; change: DayChange; shiftId?: string; reason?: string };

/** In place of a shop: the people without one. */
export const NO_SHOP = 'none';

/** Everybody who works here on one of the days, page by page. Without a shop: of all shops. */
export function useRoster({ from, to, shopId }: { from: string; to: string; shopId?: string }) {
  const query = useInfiniteQuery({
    queryKey: ['roster', from, to, shopId ?? ''],
    queryFn: async ({ pageParam }) => {
      const res = await api.get('/roster', { params: { from, to, shopId, take: 60, cursor: pageParam } });
      return { data: (res.data.data ?? []) as RosterRow[], nextCursor: (res.data.meta as { nextCursor?: string | null } | undefined)?.nextCursor };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return {
    ...query,
    data: query.data?.pages.flatMap((page) => page.data),
    // Only a first load that failed: a failed "load more" keeps the rows on screen.
    isError: query.isLoadingError,
  };
}

/** Saves, then reads the roster and the history again. */
function useRosterMutation<Input, Result>(mutationFn: (input: Input) => Promise<Result>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roster'] });
      // The result of a day is worked out from its shift.
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      // Leave is counted again: a day off takes none.
      void qc.invalidateQueries({ queryKey: ['hr-leave'] });
      void qc.invalidateQueries({ queryKey: ['hr-history'] });
    },
  });
}

export const useSetUsualShift = () =>
  useRosterMutation(async (input: UsualShiftInput) => apiData(await api.post('/roster/usual', input)) as RosterSaved);

export const useTakeBackUsualShift = () =>
  useRosterMutation(async (id: string) => apiData(await api.delete(`/roster/usual/${id}`)) as { ok: true });

export const useChangeRosterDays = () =>
  useRosterMutation(async (input: RosterDaysInput) => apiData(await api.post('/roster/days', input)) as RosterSaved);
