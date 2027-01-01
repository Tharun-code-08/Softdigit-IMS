import { useMemo } from 'react';
import { useInfiniteQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePulled } from '@/hooks/use-pulled';
import { LIST_KEPT_MS, PAGE_SIZE } from '@/lib/constants';
import { describeError } from '@/lib/errors';
import { listQuery, listView, mergeRows, nextPageAt, readPage, type ListFilters, type ListView, type PageAt } from '@/lib/paged';

export type PagedListOptions<T> = {
  /** Under the module's list key, so that the usual invalidation reaches it: [...keys.list(filters), 'pages']. */
  queryKey: QueryKey;
  path: string;
  /** Filters; empty ones are left out. */
  params?: ListFilters;
  /** Filters that only a server with pages for this list knows, such as `search`: they are not sent without `paged`. */
  pagedParams?: ListFilters;
  /**
   * False for a server that sends this list all at once and refuses to be asked for a page (`useServerCan`): then it is read as
   * a whole. Leave its search box out too.
   */
  paged?: boolean;
  /** Left out: 25, as everywhere. */
  pageSize?: number;
  /** The route's name for the page size. */
  sizeParam?: 'limit' | 'take';
  map: (raw: unknown) => T;
  rowId: (row: T) => string;
  enabled?: boolean;
  staleTime?: number;
  /** For a list that looks for new rows by itself: how often, in milliseconds. */
  refetchInterval?: number | false;
};

export type PagedList<T> = {
  rows: T[];
  rowId: (row: T) => string;
  total: number | null;
  view: ListView;
  /** Why the last load failed, in words. */
  error: string | null;
  /** The rows shown are from before: the refresh failed. */
  refreshFailed: boolean;
  /** The next page did not load. */
  moreFailed: boolean;
  /** There are more rows, for a page that has a button for them (`retryMore`) in place of a list that scrolls. */
  hasMore?: boolean;
  loadingMore: boolean;
  /** It is read again, also by itself. */
  refreshing: boolean;
  /** Somebody has asked for that, so the spinner over the list turns. Left out: whenever it is refreshing. */
  pulled?: boolean;
  /** For onEndReached. */
  loadMore: () => void;
  retryMore: () => void;
  refresh: () => void;
};

/** A list from the server, page by page to the very end (show it with components/PagedList). Behind another page it is not read again until it is back in front. */
export function usePagedList<T>(options: PagedListOptions<T>): PagedList<T> {
  const { queryKey, path, params, pagedParams, paged = true, pageSize = PAGE_SIZE, sizeParam = 'limit', map, rowId, enabled = true, staleTime, refetchInterval = false } = options;
  // A whole list has no next page: it must not be taken for the first page of the same list once the server has pages.
  const key = paged ? queryKey : [...queryKey, 'whole'];
  const isInFront = useInFront(key);
  // What leaves the memory within minutes after its last page (HR, lib/query-client) stays in use behind another page too, or one would come back to an empty list.
  const leavesSoon = (useQueryClient().getQueryDefaults(queryKey).gcTime ?? LIST_KEPT_MS) < LIST_KEPT_MS;
  const query = useInfiniteQuery({
    queryKey: key,
    enabled,
    subscribed: isInFront || leavesSoon,
    ...(staleTime !== undefined ? { staleTime } : {}),
    refetchInterval,
    initialPageParam: null as PageAt,
    queryFn: async ({ pageParam }) => {
      const res = await api.get(path, { params: listQuery({ params, pagedParams, paged, sizeParam, pageSize }, pageParam) });
      return readPage(res.data, map, pageParam);
    },
    getNextPageParam: (last, _pages, _lastAt, asked) => (paged ? nextPageAt(last, asked) : undefined),
  });
  const { pulled, pull } = usePulled(() => query.refetch());
  // rowId is the same rule on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => mergeRows(query.data?.pages ?? [], rowId), [query.data]);

  return {
    rows,
    rowId,
    total: query.data?.pages[0]?.total ?? null,
    view: !enabled && !query.data ? 'empty' : listView({ hasData: !!query.data, rows: rows.length, isError: query.isError }),
    error: query.error ? describeError(query.error).message : null,
    refreshFailed: query.isRefetchError,
    moreFailed: query.isFetchNextPageError,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    refreshing: query.isRefetching && !query.isFetchingNextPage,
    pulled,
    loadMore: () => {
      // After a failed page, only the person asks again.
      if (query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError) void query.fetchNextPage();
    },
    retryMore: () => void query.fetchNextPage(),
    refresh: () => void pull(),
  };
}
