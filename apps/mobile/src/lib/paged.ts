/**
 * Reading a list a page at a time, whatever way the route pages (a cursor, or page numbers). The
 * paging sits beside the rows, so it is read from the whole answer and never from the rows alone.
 * Pure rules, tested in paged.test.ts.
 */

/** Where a page was asked for: the start, a page number or a cursor. */
export type PageAt = string | number | null;

export type ListPage<T> = { items: T[]; next: PageAt; total: number | null };

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export function readPage<T>(body: unknown, map: (raw: unknown) => T, at: PageAt): ListPage<T> {
  // The rows may be the answer, its `data`, or `data.data` / `data.items`.
  const levels: Record<string, unknown>[] = [];
  let rows: unknown[] | null = null;
  let value: unknown = body;
  for (let depth = 0; depth < 4 && rows === null; depth += 1) {
    if (Array.isArray(value)) rows = value;
    else if (!isObject(value)) break;
    else {
      levels.push(value);
      value = Array.isArray(value.items) ? value.items : value.data;
    }
  }

  const pick = (name: string): unknown => {
    for (const level of levels) {
      const meta = isObject(level.meta) ? level.meta : null;
      const found = meta?.[name] ?? level[name];
      if (found !== undefined && found !== null) return found;
    }
    return undefined;
  };

  const total = pick('total');
  const limit = pick('limit');
  const more = pick('hasMore') ?? pick('hasNextPage');
  const cursor = pick('nextCursor');
  const totalPages = pick('totalPages');
  const numbered = pick('page');
  const page = Number(numbered ?? (typeof at === 'number' ? at : 1));

  let next: PageAt = null;
  if (more !== false) {
    if (typeof cursor === 'string' && cursor) next = cursor;
    else if (typeof totalPages === 'number') next = page < totalPages ? page + 1 : null;
    else if (more === true) next = page + 1;
    else if (numbered !== undefined && typeof total === 'number' && typeof limit === 'number' && limit > 0) next = page * limit < total ? page + 1 : null;
  }

  return { items: (rows ?? []).map(map), next, total: typeof total === 'number' ? total : null };
}

/** The next page to ask for. Stops at the end, at an empty page, and if the server repeats itself. */
export function nextPageAt(last: ListPage<unknown>, asked: readonly PageAt[]): string | number | undefined {
  if (last.next === null || last.items.length === 0 || asked.includes(last.next)) return undefined;
  return last.next;
}

/** The query parameter that asks for a page. */
export function pageQuery(at: PageAt): Record<string, string | number> {
  if (typeof at === 'number') return { page: at };
  return at ? { cursor: at } : {};
}

export type ListFilters = Record<string, string | number | boolean | undefined>;
export type ListAsked = {
  /** Empty ones are left out. */
  params?: ListFilters;
  /** Filters that only a server with pages for this list knows, such as `search`. Others refuse them, or send every row as if it had been found. */
  pagedParams?: ListFilters;
  /** False: this server sends the whole list at once, and is asked for no page of it. */
  paged?: boolean;
  /** The route's name for the page size. Null: it has a size of its own, and refuses to be asked for one. */
  sizeParam: 'limit' | 'take' | null;
  pageSize: number;
};

/** What is sent for a page of a list. */
export function listQuery({ params, pagedParams, paged = true, sizeParam, pageSize }: ListAsked, at: PageAt): Record<string, string | number | boolean> {
  const filters = Object.entries({ ...params, ...(paged ? pagedParams : {}) }).filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined && entry[1] !== '');
  return { ...Object.fromEntries(filters), ...(paged ? { ...(sizeParam ? { [sizeParam]: pageSize } : {}), ...pageQuery(at) } : {}) };
}

/** All rows so far, each once: a record added meanwhile can shift one onto two pages. */
export function mergeRows<T>(pages: readonly ListPage<T>[], id: (row: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const page of pages) {
    for (const row of page.items) {
      const key = id(row);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(row);
    }
  }
  return out;
}

export type ListView = 'loading' | 'error' | 'empty' | 'rows';

/** Rows already shown stay shown when a refresh fails: the error page is only for having nothing. */
export function listView(state: { hasData: boolean; rows: number; isError: boolean }): ListView {
  if (state.hasData) return state.rows > 0 ? 'rows' : 'empty';
  return state.isError ? 'error' : 'loading';
}
