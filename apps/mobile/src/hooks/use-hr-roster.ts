import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useChangingList } from '@/hooks/use-changing-list';
import { useHrRights } from '@/hooks/use-hr-access';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { unwrapData } from '@/lib/envelope';
import { addDays } from '@/lib/hr/dates';
import { fetchEveryRow } from '@/lib/hr/fetch-file';
import { hrKeys } from '@/lib/hr/hr-keys';
import { nameToSearch } from '@/lib/hr/roster-text';
import type { HolidayYear, RosterRow, Shift } from '@/lib/hr/roster-types';

/** Who works when, the shifts and the holidays. The shops with their rules are in use-hr-setup. */

/** Older than this, a list is read again whenever it or the app comes to the front. */
const FRESH_FOR = 5_000;
const PAGE = 60;

/** What is read again after a change of the roster: a day is worked out from its shift, and leave is counted without the days off. */
export const ROSTER_CHANGES = [hrKeys.roster, hrKeys.attendance, hrKeys.leave, hrKeys.histories, hrKeys.setupList] as const;
/** The same after a change of a shift, a holiday or the rules of a shop. */
export const SETUP_CHANGES = [hrKeys.shops, ...ROSTER_CHANGES] as const;

/**
 * Whoever may see staff records may look at the roster, the shifts, the holidays and the shops. They are changed by whoever may
 * change staff records, and with an HR role in the company only by the Owner and HR. `isToldWhy`: somebody who could do it before
 * the company had the role. The website's roster/use-may-plan.
 */
export function useHrMayPlan(): { mayPlan: boolean; isToldWhy: boolean } {
  const { changePeople, holds } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const mayWrite = holds('employee:write');
  return { mayPlan: mayWrite && changePeople && !readOnly, isToldWhy: mayWrite && !changePeople };
}

/** `week`: its Monday. `shopId`: left out for all shops. `search`: a part of a name, a number, an e-mail address or a phone number. */
export type WeekAsked = { week: string; shopId?: string; search?: string };
/** Everybody who works here on one of the days, by name and page by page. */
export function useHrRosterWeek({ week, shopId, search }: WeekAsked): PagedList<RosterRow> {
  return useChangingList(usePagedList<RosterRow>({
    queryKey: hrKeys.rosterWeek({ from: week, shopId, search }),
    path: '/roster',
    params: { from: week, to: addDays(week, 6), shopId, search },
    pageSize: PAGE,
    sizeParam: 'take',
    staleTime: FRESH_FOR,
    map: (raw) => raw as RosterRow,
    rowId: ({ employeeId }) => employeeId,
  }));
}

/** One person of the week as the roster is now: a new usual shift sends the shift and the days off together. Null: they are not in that week any more. */
export async function readRosterRow({ employeeId, name }: Pick<RosterRow, 'employeeId' | 'name'>, week: string): Promise<RosterRow | null> {
  const rows = await fetchEveryRow<RosterRow>('/roster', { from: week, to: addDays(week, 6), search: nameToSearch(name) });
  return rows.find((row) => row.employeeId === employeeId) ?? null;
}

/** The shifts by name, those in the archive last. */
export const useHrShifts = () =>
  useQuery({ queryKey: hrKeys.shifts, staleTime: FRESH_FOR, queryFn: async () => unwrapData<Shift[]>((await api.get('/shifts')).data) });

/** Last year, this year or the next one. Read anew each time the page opens, as a change sends all of a holiday. */
export const useHrHolidays = (year: number) =>
  useQuery({ queryKey: hrKeys.holidays(year), staleTime: 0, queryFn: async () => unwrapData<HolidayYear>((await api.get('/hr-holidays', { params: { year } })).data) });
