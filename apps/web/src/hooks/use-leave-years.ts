import { useEffect } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** The end of a leave year: what comes over into the next one, and what lapses. */

export type LeaveYear = {
  /** The one in which it begins. */
  year: number; from: string; to: string;
  /** The last yes; null: nobody has confirmed it yet. */
  confirmedAt: string | null; confirmedBy: string | null;
  /** Lines that nobody has confirmed. After the first yes: what has changed since. */
  open: number;
  /** Null: it can be confirmed now. */
  whyNot: { code: string; text: string } | null;
};
export type LeaveYears = { /** Those that are over, the newest first. */ years: LeaveYear[]; /** The last day of the one that goes on. */ nextEnd: string };
type EndingType = { id: string; name: string; kind: string };
export type Ending = {
  person: { employeeId: string; name: string; employeeCode: string }; type: EndingType;
  left: number; carriedOver: number; lapses: number;
  /** The fewest days that can come over. The most is `left`. */
  least: number;
  canChange: boolean;
  /** Nobody has confirmed this number yet. */
  isOpen: boolean;
  /** Of earned leave: days that were asked for and rejected. */
  rejectedDays: number;
};
export type LeaveYearPage = LeaveYear & { checked: string; types: EndingType[]; lines: Ending[]; nextCursor: number | null };
export type CarriedOver = { employeeId: string; typeId: string; carriedOver: number; reason: string };

/** Below the root of leave, so whatever changes a balance reads it again. */
const ALL = ['hr-leave', 'years'] as const;
const PATH = '/hr-leave/years';

export function useLeaveYears() {
  const query = useQuery({ queryKey: [...ALL, 'list'], queryFn: async () => apiData(await api.get(PATH)) as LeaveYears });
  // A failed refresh keeps the page, with the window that is open on it. The same below.
  return { ...query, isError: query.isLoadingError };
}

export function useLeaveYear({ year, typeId }: { year: number; typeId?: string }) {
  const query = useInfiniteQuery({
    queryKey: [...ALL, 'one', year, typeId],
    queryFn: async ({ pageParam }) => apiData(await api.get(`${PATH}/${year}`, { params: { typeId, cursor: pageParam } })) as LeaveYearPage,
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const pages = query.data?.pages;
  const [refetch, isMixed] = [query.refetch, !!pages && !query.isFetching && !query.isRefetchError && pages.some(({ checked }) => checked !== pages[0].checked)];
  // Something has changed between two pages, so all of them are read anew. Once: when that fails, the page says that it is not up to date.
  useEffect(() => { if (isMixed) void refetch(); }, [isMixed, refetch]);
  // `checked` of the first page: with the one of a later page old lines would pass as seen.
  return { ...query, data: pages && { ...pages[pages.length - 1], checked: pages[0].checked, lines: pages.flatMap(({ lines }) => lines) }, isError: query.isLoadingError };
}

/** `checked`: of the page that was looked at. The same `key` again writes nothing twice. */
export function useConfirmLeaveYear() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ year, ...body }: { year: number; key: string; checked: string; changes: CarriedOver[] }) => apiData(await api.post(`${PATH}/${year}/confirm`, body)) as LeaveYear,
    onSettled: () => { for (const root of ['hr-leave', 'hr-history', 'attendance']) void qc.invalidateQueries({ queryKey: [root] }); },
  });
}
