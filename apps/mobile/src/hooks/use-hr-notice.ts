import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useChangingList } from '@/hooks/use-changing-list';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { NoticePeopleState, NoticePerson, NoticeState } from '@/lib/hr/notice-types';
import { isSwitchedOff } from '@/lib/hr/switched-off';

/** The privacy notice of the company, and what people answered. */

const PATH = '/hr-notice';
const PAGE = 50;
/** An answer is read again whenever its page or the app comes to the front. */
const FRESH_FOR = 5_000;

type NoticeFacts = { /** The company has the privacy notice. */ available: boolean; /** A new bank account needs the yes of the person now. */ bankYesNeeded: boolean };
const facts = {
  queryKey: hrKeys.noticeAvailable,
  staleTime: 5 * 60_000,
  queryFn: async (): Promise<NoticeFacts> => {
    try {
      const answer = unwrapData<Partial<NoticeFacts> | null>((await api.get(`${PATH}/available`)).data);
      return { available: answer?.available === true, bankYesNeeded: answer?.bankYesNeeded === true };
    } catch (error) {
      // A server that does not know it has none.
      if (isSwitchedOff(error)) return { available: false, bankYesNeeded: false };
      throw error;
    }
  },
};
const isAvailable = ({ available }: NoticeFacts) => available;
/** What the company has of the privacy notice, for a staff record. */
export const useHrNoticeFacts = (enabled = true) => useQuery({ ...facts, enabled });
/** Whether the company has the privacy notice. */
export const useHrNoticeOn = (enabled = true) => useQuery({ ...facts, enabled, select: isAvailable });

/** The draft, and every version that was published. Read anew each time a page opens: a draft is saved against the one that was opened. */
export function useHrNotice() {
  return useQuery({ queryKey: hrKeys.noticeVersions, staleTime: 0, queryFn: async () => unwrapData<NoticeState>((await api.get(PATH)).data) });
}

/** What one person answered. Needs `employee:write`, and a company that has the notice. */
export function useHrNoticePerson(employeeId: string) {
  return useQuery({
    queryKey: hrKeys.noticeAnswer(employeeId),
    staleTime: FRESH_FOR,
    queryFn: async () => unwrapData<NoticePerson>((await api.get(`${PATH}/people/${encodeURIComponent(employeeId)}`)).data),
  });
}

/** One line for each working person, by name. */
export function useHrNoticePeople(asked: { state?: NoticePeopleState; search?: string }): PagedList<NoticePerson> {
  return useChangingList(usePagedList<NoticePerson>({
    queryKey: hrKeys.noticePeople(asked),
    path: `${PATH}/people`,
    params: asked,
    pageSize: PAGE,
    sizeParam: 'take',
    map: (raw) => raw as NoticePerson,
    rowId: ({ employeeId }) => employeeId,
  }));
}
