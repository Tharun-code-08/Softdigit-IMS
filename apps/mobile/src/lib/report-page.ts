import type { ListPage, PageAt } from '@/lib/paged';

/**
 * A report that the server sends a page at a time: `{ summary, items, pagination: { page, limit, totalCount } }`, or with `rows` in place of `items`. The
 * summary is over all its pages. For the `read` of hooks/use-paged-list. Pure, tested in report-page.test.ts.
 */
export type ReportPage<T, S> = ListPage<T> & { summary: S };

export type Fields = Record<string, unknown>;
export const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {});

/** A figure, which can come as text; 0 when it is none. */
export function figure(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}
export const words = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The most rows that one answer brings. Each answer also works out the sums, so there are few of them. */
export const REPORT_ROWS = 100;

/**
 * `summaryOf` reads the sums. Each row is given its place in the report as `at`: one product can stand there once for each shop, without a word
 * of the shop, and no row is to be left out as a repeated one.
 */
export const readReport =
  <S>(summaryOf: (summary: Fields) => S) =>
  <T extends object>(body: unknown, map: (raw: unknown) => T, at: PageAt): ReportPage<T, S> => {
    const outer = fieldsOf(body);
    const report = 'data' in outer ? fieldsOf(outer.data) : outer;
    const items = [report.items, report.rows].find((rows): rows is unknown[] => Array.isArray(rows)) ?? [];
    const { limit, totalCount } = fieldsOf(report.pagination);
    const page = typeof at === 'number' ? at : 1;
    const size = figure(limit);
    const total = figure(totalCount);
    return {
      items: items.map((raw, index) => ({ ...map(raw), at: (page - 1) * size + index })),
      next: items.length > 0 && size > 0 && page * size < total ? page + 1 : null,
      total,
      summary: summaryOf(fieldsOf(report.summary)),
    };
  };
