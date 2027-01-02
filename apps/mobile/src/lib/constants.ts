export const PAGE_SIZE = 25;

export const QUERY_STALE_TIME = {
  dashboard: 5 * 60_000,
  products: 60_000,
  alerts: 20_000,
  lists: 30_000,
} as const;

/** Lists, searches and filters leave the memory this long after the last page that showed them (other times: lib/query-client). */
export const LIST_KEPT_MS = 30 * 60_000;

export const SEARCH = {
  DEBOUNCE_MS: 500,
  MIN_LENGTH: 2,
} as const;
