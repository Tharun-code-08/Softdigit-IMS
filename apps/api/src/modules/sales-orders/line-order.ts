import type { Prisma } from '@prisma/client';

/**
 * Sales order lines in the order they were entered: their line number, then (lines from before line numbers, and
 * as a tiebreak) when and which. All lines of an order are written at once, so created_at alone ties.
 */
export const SO_LINE_ORDER = [{ lineNo: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] satisfies Prisma.SalesOrderItemOrderByWithRelationInput[];

/** The same order for lines already loaded (a delivery's lines, by the order line each ships). */
export function bySoLine(a: { lineNo: number | null; createdAt: Date; id: string }, b: { lineNo: number | null; createdAt: Date; id: string }): number {
  if (a.lineNo !== b.lineNo) return a.lineNo === null ? 1 : b.lineNo === null ? -1 : a.lineNo - b.lineNo;
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}
