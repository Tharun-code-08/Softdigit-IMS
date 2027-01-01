import { useEffect, useRef } from 'react';
import type { PagedList } from '@/hooks/use-paged-list';

/**
 * A list page by page whose rows are changed on the page that shows them. Asking for the next page stops a refresh that is under
 * way, and then a row that was just changed would stay as it was. So the next page waits for the refresh, as in useHrApprovals.
 */
export function useChangingList<T>(list: PagedList<T>): PagedList<T> {
  const { refreshing, loadMore } = list;
  const wantsMore = useRef(false);
  useEffect(() => {
    if (refreshing || !wantsMore.current) return;
    wantsMore.current = false;
    loadMore();
  });
  return {
    ...list,
    loadMore: () => {
      if (refreshing) wantsMore.current = true;
      else loadMore();
    },
  };
}
