import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { NoticePeopleState, NoticePerson, NoticeState } from '@/lib/hr/notice-types';
import { isSwitchedOff } from '@/lib/hr/switched-off';

/** The privacy notice of the company, and what people answered. */

const PATH = '/hr-notice';
const PAGE = 50;

/** Whether the company has the privacy notice. A server that does not know it has none. */
export function useHrNoticeOn(enabled = true) {
  return useQuery({
    queryKey: hrKeys.noticeAvailable,
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      try {
        return unwrapData<{ available?: boolean } | null>((await api.get(`${PATH}/available`)).data)?.available === true;
      } catch (error) {
        if (isSwitchedOff(error)) return false;
        throw error;
      }
    },
  });
}

/** The draft, and every version that was published. Read anew each time a page opens: a draft is saved against the one that was opened. */
export function useHrNotice() {
  return useQuery({ queryKey: hrKeys.noticeVersions, staleTime: 0, queryFn: async () => unwrapData<NoticeState>((await api.get(PATH)).data) });
}

/** One line for each working person, by name. */
export function useHrNoticePeople(asked: { state?: NoticePeopleState; search?: string }): PagedList<NoticePerson> {
  return usePagedList<NoticePerson>({
    queryKey: hrKeys.noticePeople(asked),
    path: `${PATH}/people`,
    params: asked,
    pageSize: PAGE,
    sizeParam: 'take',
    map: (raw) => raw as NoticePerson,
    rowId: ({ employeeId }) => employeeId,
  });
}
