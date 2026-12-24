import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** The privacy notice of the company. Days are YYYY-MM-DD, in the company's time zone. */

export type NoticeText = {
  text: string;
  textTamil: string | null;
  bankText: string;
  bankTextTamil: string | null;
  contactName: string;
  /** A phone number or an email address. */
  contactReach: string;
};
/** `version` goes up with every save, so that nobody writes over what somebody else saved in the meantime. */
export type NoticeDraft = NoticeText & { version: number };
export type Notice = NoticeText & {
  id: string;
  version: number;
  /** Goes up only when the bank text changed. The yes of a person belongs to it. */
  bankVersion: number;
  from: string;
  publishedBy: string | null;
  publishedAt: string;
};
export type NoticeState = { draft: NoticeDraft | null; current: Notice | null; coming: Notice | null; earlier: Notice[] };

/** Not read yet, read, not agreed, never asked or answered about the bank account, and a no there. */
export type NoticePeopleFilter = 'NOT_YET' | 'READ' | 'NOT_AGREED' | 'NO_BANK_YES' | 'BANK_NO';
export type NoticePerson = {
  employeeId: string;
  name: string;
  shop: string | null;
  /** The answer to the version in force. */
  answer: 'READ' | 'NOT_AGREED' | null;
  /** The version of the last answer, which can be an older one. */
  version: number | null;
  at: string | null;
  how: 'APP' | 'PAPER' | null;
  bank: 'YES' | 'NO' | null;
  /** Whether any bank detail is saved. An older server leaves it out. */
  hasAccount?: boolean;
};
export type PaperAnswer = { employeeId: string; noticeId: string; notice: boolean; bank: 'YES' | 'NO' | null; signedOn: string };

const isMissing = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 404;

type Available = { available: boolean; bankYesNeeded?: boolean };

/** A server that does not have the notice yet answers 404, which is a no. */
function useAvailable<T>(enabled: boolean, select: (answer: Available) => T) {
  return useQuery({
    queryKey: ['hr-notice', 'available'],
    queryFn: async () => {
      try {
        return apiData(await api.get('/hr-notice/available')) as Available;
      } catch (error) {
        if (isMissing(error)) return { available: false };
        throw error;
      }
    },
    enabled,
    staleTime: 5 * 60_000,
    select,
  });
}
/** Whether the notice is switched on for this company. */
export const useHrNoticeAvailable = (enabled: boolean) => useAvailable(enabled, ({ available }) => available);
/** Whether a new bank account needs the yes of the person now. */
export const useBankYesNeeded = (enabled: boolean) => useAvailable(enabled, ({ bankYesNeeded }) => bankYesNeeded === true);

/** The answers of one employee. */
export function useNoticePerson(employeeId: string, enabled: boolean) {
  return useQuery({ queryKey: ['hr-notice', 'person', employeeId], queryFn: async () => apiData(await api.get(`/hr-notice/people/${employeeId}`)) as NoticePerson, enabled });
}

export function useNotice() {
  const query = useQuery({ queryKey: ['hr-notice', 'versions'], queryFn: async () => apiData(await api.get('/hr-notice')) as NoticeState });
  // A failed refresh keeps the page, with the text that is being typed on it.
  return { ...query, isError: query.isLoadingError };
}

export function useNoticePeople(filters: { state?: NoticePeopleFilter; search?: string }) {
  const query = useInfiniteQuery({
    queryKey: ['hr-notice', 'people', filters],
    queryFn: async ({ pageParam }) => {
      const res = await api.get('/hr-notice/people', { params: { state: filters.state, search: filters.search || undefined, take: 50, cursor: pageParam } });
      return { data: (res.data.data ?? []) as NoticePerson[], nextCursor: (res.data.meta as { nextCursor?: string | null } | undefined)?.nextCursor ?? null };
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

/** Loads again after a refusal too: it often means that somebody else changed something. */
function useNoticeMutation<Input, Result>(mutationFn: (input: Input) => Promise<Result>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['hr-notice'] });
      void qc.invalidateQueries({ queryKey: ['hr-history'] });
    },
  });
}

/** `version` is that of the draft that was opened, null when there was none. */
export const useSaveNoticeDraft = () =>
  useNoticeMutation(async (draft: NoticeText & { version: number | null }) => apiData(await api.put('/hr-notice/draft', draft)) as NoticeDraft);

export const usePublishNotice = () =>
  useNoticeMutation(async (input: { from: string; version: number }) => apiData(await api.post('/hr-notice/publish', input)) as Notice);

export const useTakeBackNotice = () => useNoticeMutation(async (id: string) => apiData(await api.post(`/hr-notice/${id}/take-back`)) as NoticeDraft);

export const useSignedOnPaper = () => useNoticeMutation(async (answer: PaperAnswer) => apiData(await api.post('/hr-notice/paper', answer)) as NoticePerson);
