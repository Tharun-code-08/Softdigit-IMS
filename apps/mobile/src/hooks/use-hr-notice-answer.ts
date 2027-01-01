import { useQuery, type QueryKey } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { NoticePerson, NoticeVersion } from '@/lib/hr/notice-answer';

/** The answer of one person to the privacy notice. Needs `employee:write`, and a company that has the notice. */

const FRESH_FOR = 5_000;

/** An answer changes what waits in Approvals, and a yes or no whether an account can be entered. */
export const NOTICE_ANSWERED: readonly QueryKey[] = [hrKeys.allOfNotice, hrKeys.histories, hrKeys.attendance, hrKeys.payroll, hrKeys.home, hrKeys.setupList];

export function useNoticePerson(employeeId: string) {
  return useQuery({
    queryKey: hrKeys.noticeAnswer(employeeId),
    staleTime: FRESH_FOR,
    queryFn: async () => unwrapData<NoticePerson>((await api.get(`/hr-notice/people/${encodeURIComponent(employeeId)}`)).data),
  });
}

type Versions = { current: NoticeVersion | null; coming: NoticeVersion | null; earlier: NoticeVersion[] };
/** The one that is coming, the one in force, and the earlier ones, newest first. Their texts are not kept. */
export function useNoticeVersions() {
  return useQuery({
    queryKey: hrKeys.noticesPublished,
    staleTime: FRESH_FOR,
    queryFn: async () => {
      const { coming, current, earlier } = unwrapData<Versions>((await api.get('/hr-notice')).data);
      const all = [coming, current, ...earlier].filter((version) => version !== null).map(({ id, version, from }): NoticeVersion => ({ id, version, from }));
      return { all, current: current?.from ?? null };
    },
  });
}
