import { useMemo } from 'react';
import { useNotificationList } from '@/hooks/use-notifications';
import type { PagedList } from '@/hooks/use-paged-list';
import { usePulled } from '@/hooks/use-pulled';
import { describeError } from '@/lib/errors';
import type { ServerNotification } from '@/lib/notification-rules';
import { listView, mergeRows } from '@/lib/paged';

const idOf = ({ id }: ServerNotification) => id;

/** The notifications as a list of the kit draws them (kit/ListPage). */
export function useInbox(unreadOnly: boolean): PagedList<ServerNotification> {
  const query = useNotificationList(unreadOnly);
  const { pulled, pull } = usePulled(() => query.refetch());
  const pages = query.data?.pages;
  const rows = useMemo(() => mergeRows((pages ?? []).map(({ data }) => ({ items: data, next: null, total: null })), idOf), [pages]);
  return {
    rows,
    rowId: idOf,
    total: pages?.[0]?.total ?? null,
    view: listView({ hasData: pages !== undefined, rows: rows.length, isError: query.isError }),
    error: query.error ? describeError(query.error).message : null,
    refreshFailed: query.isRefetchError,
    moreFailed: query.isFetchNextPageError,
    loadingMore: query.isFetchingNextPage,
    refreshing: pulled,
    loadMore: () => {
      // After a failed page, only the person asks again.
      if (query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError) void query.fetchNextPage();
    },
    retryMore: () => void query.fetchNextPage(),
    refresh: () => void pull(),
  };
}
