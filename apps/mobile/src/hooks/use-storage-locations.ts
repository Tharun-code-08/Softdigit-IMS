import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useNoAnswer, useWorkCopy } from '@/hooks/use-work-copy';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { placesIn } from '@/lib/work-copy';

export type StorageLocation = {
  id: string;
  shopId: string;
  code: string;
  name: string;
  isActive: boolean;
};

const slKeys = {
  all: ['storage-locations'] as const,
  list: (shopId?: string) => [...slKeys.all, 'list', shopId ?? 'all'] as const,
};

function extractRows(payload: unknown): StorageLocation[] {
  if (Array.isArray(payload)) return payload as StorageLocation[];
  if (!payload || typeof payload !== 'object') return [];
  const source = payload as { data?: unknown; items?: unknown[] };
  if (Array.isArray(source.items)) return source.items as StorageLocation[];
  if (Array.isArray(source.data)) return source.data as StorageLocation[];
  if (source.data && typeof source.data === 'object') {
    return extractRows(source.data);
  }
  return [];
}

export function useStorageLocations(shopId?: string) {
  return useQuery({
    queryKey: slKeys.list(shopId),
    queryFn: async () => {
      const res = await api.get('/storage-locations', {
        params: shopId ? { shop_id: shopId } : undefined,
      });
      return extractRows(res.data);
    },
    enabled: !!shopId,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/**
 * The storage areas of a shop, for a document that can be made without a signal: without an answer, those of the phone. `hint`: why there is none in use, ''
 * while there is, or while nobody knows yet.
 */
export function useAreasOfShop(shopId: string): { areas: StorageLocation[]; hint: string } {
  const query = useStorageLocations(shopId || undefined);
  const { copy } = useWorkCopy();
  const isUnanswered = useNoAnswer(query, shopId);
  const kept = isUnanswered ? copy.get('places') : undefined;
  const areas = query.data ?? (kept ? placesIn(kept.rows, shopId) : []);
  return { areas, hint: shopId && !areas.some(({ isActive }) => isActive) ? whyNone({ isUnanswered: isUnanswered && areas.length === 0, isError: query.isError && areas.length === 0, isKnown: areas.length > 0 || query.data !== undefined }) : '' };
}
function whyNone({ isUnanswered, isError, isKnown }: { isUnanswered: boolean; isError: boolean; isKnown: boolean }): string {
  if (isUnanswered) return 'The storage areas of this shop are not on this phone yet. Connect once.';
  if (isError) return 'The storage areas could not be loaded. Connect, and open this again.';
  return isKnown ? 'This shop has no storage area yet. Add one on the website.' : '';
}
