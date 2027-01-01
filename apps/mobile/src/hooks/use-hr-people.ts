import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { hrKeys } from '@/lib/hr/hr-keys';
import { readPerson, type PersonFound } from '@/lib/hr/people';

const PAGE = 30;

/** The staff to choose from, by name and page by page: the server searches, as the phone never has everybody. `all`: also who is in the archive. */
export function useHrPeople({ search, state, enabled }: { search: string; state: 'active' | 'all'; enabled: boolean }): PagedList<PersonFound> {
  return usePagedList<PersonFound>({
    queryKey: hrKeys.peopleToChoose({ search, state }),
    path: '/employees',
    params: { search, state },
    pageSize: PAGE,
    sizeParam: 'take',
    enabled,
    map: readPerson,
    rowId: ({ id }) => id,
  });
}
