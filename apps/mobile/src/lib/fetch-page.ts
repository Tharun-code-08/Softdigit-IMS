/** Reading the rows of a list a page at a time, and the numbers in them, for the hooks that do not use `usePagedList`. */
import { api } from '@/api/client';
import type { Contract } from '@/contracts/shape';
import { checked } from '@/lib/answer-check';
import { PAGE_SIZE } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';

type CursorMeta = { nextCursor?: string | null; hasMore?: boolean };
type Page<T> = { items: T[]; nextCursor: string | undefined };

/** One page of a cursor-paged list endpoint (`take` + `cursor`, `meta.nextCursor`). */
export async function fetchPage<T>(
  path: string,
  params: Record<string, string | number | undefined>,
  cursor: string | undefined,
  map: (row: Record<string, unknown>) => T,
  contract?: Contract,
): Promise<Page<T>> {
  const query: Record<string, string | number> = { take: PAGE_SIZE };
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query[key] = value;
  }
  if (cursor) query.cursor = cursor;
  const res = await api.get(path, { params: query });
  if (contract && !cursor) checked(contract, res.data);
  const rows = unwrapData<unknown>(res.data);
  const meta = (res.data as { meta?: CursorMeta } | undefined)?.meta;
  return {
    items: Array.isArray(rows) ? rows.map((row) => map(row as Record<string, unknown>)) : [],
    nextCursor: meta?.hasMore ? (meta.nextCursor ?? undefined) : undefined,
  };
}

/** A figure of a row, which the server may send as text; 0 when it is no number. */
export const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};
