import type { LeadFilters, QuickView } from './types';

/** The lead list's state in its address, so a filtered list can be bookmarked, shared and gone back to. */
export type ListState = { board: boolean; filters: LeadFilters; page: number };

export const QUICK: { value: QuickView | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'mine', label: 'My leads' },
  { value: 'unassigned', label: 'Unassigned' },
  { value: 'today', label: 'Follow-up today' },
  { value: 'overdue', label: 'Overdue' },
];
const isQuick = (value: string | null): value is QuickView => QUICK.some((one) => one.value !== '' && one.value === value);

export function readListState(params: URLSearchParams): ListState {
  const text = (name: string) => params.get(name)?.trim() || undefined;
  const view = params.get('view');
  const quick = params.get('quick');
  return {
    board: view === 'board',
    filters: {
      // A notification links to `?view=mine`, the API's own name for the quick filter.
      quick: isQuick(quick) ? quick : isQuick(view) ? view : undefined,
      q: text('q'),
      status: text('status'),
      source: text('source'),
      ownerId: text('owner'),
      shopId: text('shop'),
      closed: params.get('closed') === 'true' || undefined,
      temperature: (['HOT', 'WARM', 'COLD'] as const).find((one) => one === params.get('score')),
      verify: params.get('verify') === 'true' || undefined,
      by: text('by'),
      min: text('min'),
      max: text('max'),
      sort: text('sort'),
      order: (['asc', 'desc'] as const).find((one) => one === params.get('order')),
    },
    page: Math.max(1, Math.floor(Number(params.get('page'))) || 1),
  };
}

export function writeListState({ board, filters, page }: ListState): Record<string, string> {
  const params = { view: board ? 'board' : undefined, quick: filters.quick, q: filters.q, status: filters.status, source: filters.source, owner: filters.ownerId, shop: filters.shopId, closed: filters.closed ? 'true' : undefined, score: filters.temperature, verify: filters.verify ? 'true' : undefined, by: filters.by, min: filters.min, max: filters.max, sort: filters.sort, order: filters.order, page: page > 1 ? String(page) : undefined };
  return Object.fromEntries(Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1])));
}

/** An order is no filter, and neither is a range with no end typed yet. */
const NOT_A_FILTER: readonly string[] = ['sort', 'order', 'by'];
export const hasFilters = (filters: LeadFilters) => Object.entries(filters).some(([name, value]) => !NOT_A_FILTER.includes(name) && Boolean(value));
