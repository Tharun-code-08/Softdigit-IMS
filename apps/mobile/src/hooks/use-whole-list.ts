import { useState } from 'react';
import type { PagedList } from '@/hooks/use-paged-list';
import { describeError } from '@/lib/errors';
import { listView } from '@/lib/paged';

type Reading = { data: unknown; isError: boolean; isRefetchError: boolean; error: unknown; refetch: () => Promise<unknown> };

/**
 * A list that the server sends all at once, for components that show a list page by page (PagedList, hr/HrList). `rows`:
 * those of the answer that are shown now.
 */
export function useWholeList<T>({ data, isError, isRefetchError, error, refetch }: Reading, rows: T[], rowId: (row: T) => string): PagedList<T> {
  // Not what the query says: that is true too while it reads the list again by itself.
  const [pulled, setPulled] = useState(false);
  async function refresh() {
    setPulled(true);
    await refetch();
    setPulled(false);
  }
  return {
    rows,
    rowId,
    total: rows.length,
    view: listView({ hasData: data !== undefined, rows: rows.length, isError }),
    error: error ? describeError(error).message : null,
    refreshFailed: isRefetchError,
    moreFailed: false,
    loadingMore: false,
    refreshing: pulled,
    loadMore: () => undefined,
    retryMore: () => undefined,
    refresh: () => void refresh(),
  };
}
