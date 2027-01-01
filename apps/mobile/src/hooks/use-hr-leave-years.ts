import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrNumbered } from '@/hooks/use-hr-numbered';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import { endingKey, type Ending, type LeaveYearPage, type LeaveYears } from '@/lib/hr/leave-year';

/** The leave years that are over, and what comes over from one of them. Below the key of leave, so whatever changes a balance reads them again. */

const PATH = '/hr-leave/years';

export function useHrLeaveYears() {
  return useQuery({ queryKey: hrKeys.leaveYears, queryFn: async () => unwrapData<LeaveYears>((await api.get(PATH)).data) });
}

/** What everybody had left when the year ended. `checked` and `types` are those of the first page: with the name of a later page old lines would pass as seen. */
export function useHrLeaveYear({ year, typeId }: { year: number; typeId?: string }) {
  const { list, pages, first, isFetching, isRefetchError, refetch } = useHrNumbered<Ending, LeaveYearPage>({
    queryKey: hrKeys.leaveYear(year, typeId),
    path: `${PATH}/${year}`,
    params: { typeId },
    rowId: endingKey,
  });
  // Something has changed between two pages, so all of them are read anew. Once: when that fails, the page says that it is not up to date.
  const isMixed = !isFetching && !isRefetchError && (pages ?? []).some(({ checked }) => checked !== first?.checked);
  useEffect(() => {
    if (isMixed) void refetch();
  }, [isMixed, refetch]);
  return { list, checked: first?.checked, types: first?.types ?? [] };
}
