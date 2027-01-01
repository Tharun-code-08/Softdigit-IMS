import { useMemo } from 'react';
import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { PagedList } from '@/hooks/use-paged-list';
import { usePulled } from '@/hooks/use-pulled';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { listView } from '@/lib/paged';

/** One answer: some of the lines beside what is true of all of them, and the number with which to ask for the next ones. */
type NumberedPage<Line> = { lines: Line[]; nextCursor: number | null };

/**
 * A list that the server sends with numbers for its pages and with more than its lines, such as how many there are of each
 * kind. hooks/use-paged-list reads neither. `first`: the first page, whose numbers are those of the lines one sees first.
 */
export function useHrNumbered<Line, Page extends NumberedPage<Line>>({ queryKey, path, params, rowId, enabled = true, staleTime = 0 }: {
  queryKey: QueryKey;
  path: string;
  params: Record<string, string | undefined>;
  rowId: (line: Line) => string;
  enabled?: boolean;
  staleTime?: number;
}) {
  const query = useInfiniteQuery({
    queryKey,
    enabled,
    staleTime,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => unwrapData<Page>((await api.get(path, { params: { ...params, ...(pageParam > 0 && { cursor: pageParam }) } })).data),
    // A server that repeats itself would never come to an end.
    getNextPageParam: (last, _pages, at) => (last.nextCursor !== null && last.nextCursor > at ? last.nextCursor : undefined),
  });
  const { pulled, pull } = usePulled(() => query.refetch());
  const pages = query.data?.pages;
  const rows = useMemo(() => {
    // A line that was added meanwhile can shift one onto two pages.
    const byId = new Map<string, Line>();
    for (const { lines } of pages ?? []) for (const line of lines) byId.set(rowId(line), line);
    return [...byId.values()];
    // rowId is the same rule on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages]);

  const list: PagedList<Line> = {
    rows,
    rowId,
    total: null,
    view: listView({ hasData: pages !== undefined, rows: rows.length, isError: query.isError }),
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
  return { list, pages, first: pages?.[0], isFetching: query.isFetching, isRefetchError: query.isRefetchError, refetch: query.refetch };
}
