import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useHrNumbered } from '@/hooks/use-hr-numbered';
import { unwrapData } from '@/lib/envelope';
import { hrKeys } from '@/lib/hr/hr-keys';
import { openLineId } from '@/lib/hr/month-text';
import type { ClosedPerson, ClosingMonth, OpenKind, OpenLine, OpenLinesPage } from '@/lib/hr/month-types';

/**
 * The months that HR closes. Whatever is settled on another page changes these answers, and this page stays below that one:
 * `isInFront` is true only while it is in front, and each time it comes there all of them are read anew.
 */

const ANEW = { staleTime: 0 };
const PATH = '/hr-months';

/** The newest first. Empty while no first month is set. */
export function useHrMonths(isInFront: boolean) {
  return useQuery({ queryKey: hrKeys.monthList, enabled: isInFront, ...ANEW, queryFn: async () => unwrapData<ClosingMonth[]>((await api.get(PATH)).data) });
}

type Asked = { month: string; shopId?: string };
/** What has to be settled before the month can be closed, by person and day. `first.counts`: how many there are of each kind. */
export function useHrOpenLines({ month, kind, shopId }: Asked & { kind?: OpenKind }, isInFront: boolean) {
  return useHrNumbered<OpenLine, OpenLinesPage>({
    queryKey: hrKeys.monthOpen({ month, kind, shopId }),
    path: `${PATH}/${month}/open`,
    params: { kind, shopId },
    rowId: openLineId,
    enabled: isInFront,
    ...ANEW,
  });
}

/** The sums and the leave of everybody whose days of the month are closed. Also for a file: then it is read anew, and not kept in the memory. */
export const fetchHrClosedPeople = async ({ month, shopId }: Asked): Promise<ClosedPerson[]> => unwrapData<ClosedPerson[]>((await api.get(`${PATH}/${month}/people`, { params: { shopId } })).data);
export function useHrClosedPeople(asked: Asked, isInFront: boolean) {
  return useQuery({ queryKey: hrKeys.monthPeople(asked.month, asked.shopId), enabled: isInFront, ...ANEW, queryFn: () => fetchHrClosedPeople(asked) });
}
