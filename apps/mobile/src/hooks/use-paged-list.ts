import { useMemo } from 'react';
import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import { api } from '@/api/client';
import { describeError } from '@/lib/errors';
import { listView, mergeRows, nextPageAt, pageQuery, readPage, type ListView, type PageAt } from '@/lib/paged';

export type PagedListOptions<T> = {
  /** Under the module's list key, so that the usual invalidation reaches it: [...keys.list(filters), 'pages']. */
  queryKey: QueryKey;
  path: string;
  /** Filters; empty ones are left out. */
  params?: Record<string, string | number | boolean | undefined>;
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
  refreshing: boolean;
  /** For onEndReached. */
  loadMore: () => void;
  retryMore: () => void;
  refresh: () => void;
};

/** A list from the server, page by page to the very end (show it with components/PagedList). */
export function usePagedList<T>(options: PagedListOptions<T>): PagedList<T> {
  const { queryKey, path, params, pageSize = 25, sizeParam = 'limit', map, rowId, enabled = true, staleTime, refetchInterval = false } = options;
  const query = useInfiniteQuery({
    queryKey,
    enabled,
    ...(staleTime !== undefined ? { staleTime } : {}),
    refetchInterval,
    initialPageParam: null as PageAt,
    queryFn: async ({ pageParam }) => {
      const filters = Object.fromEntries(Object.entries(params ?? {}).filter(([, value]) => value !== undefined && value !== ''));
      const res = await api.get(path, { params: { ...filters, [sizeParam]: pageSize, ...pageQuery(pageParam) } });
      return readPage(res.data, map, pageParam);
    },
    getNextPageParam: (last, _pages, _lastAt, asked) => nextPageAt(last, asked),
  });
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
    loadMore: () => {
      // After a failed page, only the person asks again.
      if (query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError) void query.fetchNextPage();
    },
    retryMore: () => void query.fetchNextPage(),
    refresh: () => void query.refetch(),
  };
}
