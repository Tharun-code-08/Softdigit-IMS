export type CursorPage = {
  take: number;
  cursor?: string;
};

export function clampTake(take?: number) {
  const t = take ?? 20;
  if (t < 1) return 1;
  if (t > 100) return 100;
  return t;
}

export function prismaCursorArgs(page: CursorPage): { take: number; skip?: number; cursor?: { id: string }; skipCursor?: boolean } {
  const take = clampTake(page.take);
  if (!page.cursor) {
    return { take: take + 1 };
  }
  return { take: take + 1, skip: 1, cursor: { id: page.cursor } };
}

export function buildMeta<T extends { id: string }>(rows: T[], take: number) {
  const hasMore = rows.length > take;
  const items = hasMore ? rows.slice(0, take) : rows;
  const nextCursor = hasMore ? items[items.length - 1]?.id ?? null : null;
  return { items, meta: { nextCursor, limit: take, hasMore } };
}

export type PageQuery = { take?: number; cursor?: string };

/** The page size of a query read by name; anything but a whole number is as if it was not sent. */
export function takeOf(value: string | undefined): number | undefined {
  const take = value?.trim() ? Number(value) : NaN;
  return Number.isInteger(take) ? take : undefined;
}

/**
 * For a list that was always sent whole: a caller that asks for pages (`take` or `cursor`) gets `{ data, meta }` page by
 * page, everybody else the plain list as before (its newest `whole` rows, or all of them). `args` goes into `findMany`,
 * `answer` makes the answer of its rows.
 */
export function pageOrWhole(query: PageQuery, whole?: number) {
  const paged = query.take !== undefined || Boolean(query.cursor);
  const take = clampTake(query.take);
  const args: { take?: number; skip?: number; cursor?: { id: string } } = !paged
    ? whole === undefined ? {} : { take: whole }
    : { take: take + 1, ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}) };
  const answer = <T extends { id: string }>(rows: T[]) => {
    if (!paged) return rows;
    const { items, meta } = buildMeta(rows, take);
    return { data: items, meta };
  };
  return { paged, args, answer };
}
