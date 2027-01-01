import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useLinkFilter } from '@/hooks/use-apps';
import { useInFront } from '@/hooks/use-in-front';
import { useServerCan } from '@/hooks/use-server-can';
import type { PhoneAppId } from '@/lib/apps/manifest';
import { readPage } from '@/lib/paged';
import { queryClient } from '@/lib/query-client';
import { searchKeys } from '@/lib/query-keys';
import { isNetworkError, searchSavedProducts } from '@/lib/saved-products';
import { FEWEST_LETTERS, kindsFor, mergeResults, productHit, searchParams, SHOWN_OF_EACH, type SearchGroup, type SearchHit, type SearchRules } from '@/lib/search-kinds';

const FRESH_MS = 30_000;
/** Names and numbers of customers: what nobody looks at any more leaves the memory soon. None of it is written to the phone. */
const KEPT_MS = 5 * 60_000;

/** `isSaved`: without an answer, out of the products that are on the phone. */
type Found = { hits: SearchHit[]; isSaved: boolean };

async function searchOne(rules: SearchRules, search: string, shopId: string, signal: AbortSignal): Promise<Found> {
  try {
    const { data } = await api.get<unknown>(rules.path, { params: searchParams(rules, search, shopId), signal });
    return { hits: readPage(data, (raw) => rules.toHit(raw, shopId), null).items, isSaved: false };
  } catch (error) {
    if (rules.kind !== 'products' || signal.aborted || !isNetworkError(error)) throw error;
    return { hits: searchSavedProducts(queryClient, search, { activeOnly: true, limit: SHOWN_OF_EACH + 1, shopId }).map((product) => productHit(product, shopId)), isSaved: true };
  }
}

/** The kinds of records that this person can search, in the order of the app they come from. */
export function useSearchKinds(app: PhoneAppId): SearchRules[] {
  const isVisible = useLinkFilter();
  const isNewServer = useServerCan('document-search');
  return useMemo(() => kindsFor({ app, isVisible, isNewServer }), [app, isVisible, isNewServer]);
}

export type GlobalSearch = {
  /** Enough is typed to look for. */
  isAsked: boolean;
  exact: SearchHit[];
  groups: SearchGroup[];
  /** Some kinds have not answered yet. */
  isLoading: boolean;
  /** Some kinds could not be searched: what the others have found stands there all the same. */
  hasFailed: boolean;
  /** The products come from the phone. */
  isSaved: boolean;
  retry: () => void;
};

/**
 * Looks through every kind at once, with a request for each. Those for an earlier text are called off, and those behind another page too: back in front
 * it looks again for what is old by then. `shopId`: '' for every shop.
 */
export function useGlobalSearch({ kinds, search, shopId }: { kinds: readonly SearchRules[]; search: string; shopId: string }): GlobalSearch {
  const isAsked = search.length >= FEWEST_LETTERS;
  const answers = useQueries({
    subscribed: useInFront(),
    queries: kinds.map((rules) => ({
      queryKey: searchKeys.of(rules.kind, { search, shopId }),
      enabled: isAsked,
      retry: false,
      staleTime: FRESH_MS,
      gcTime: KEPT_MS,
      queryFn: ({ signal }: { signal: AbortSignal }): Promise<Found> => searchOne(rules, search, shopId, signal),
    })),
  });
  const failed = answers.filter(({ isError, isFetching }) => isError && !isFetching);
  return {
    isAsked,
    ...mergeResults(kinds, isAsked ? answers.map(({ data }) => data?.hits) : [], search),
    isLoading: isAsked && answers.some(({ isFetching, data }) => isFetching && data === undefined),
    hasFailed: isAsked && failed.length > 0,
    isSaved: isAsked && answers.some(({ data }) => data?.isSaved === true),
    retry: () => failed.forEach(({ refetch }) => void refetch()),
  };
}
