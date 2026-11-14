import { BadRequestException } from '@nestjs/common';

/** Pure rules for aging reports: the buckets, their labels, and which bucket a document falls in. */

export type AgingBasis = 'DUE_DATE' | 'POSTING_DATE';
export const DEFAULT_AGING_BUCKETS = [30, 60, 90, 120];

/** Bucket boundaries from a query ("30,60,90"): rising whole days, at most eight; the default otherwise. */
export function parseBuckets(raw?: string | number[] | null, fallback: number[] = DEFAULT_AGING_BUCKETS): number[] {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const values = (Array.isArray(raw) ? raw : raw.split(',')).map((v) => Number(String(v).trim()));
  if (!values.length || values.length > 8 || values.some((v) => !Number.isInteger(v) || v <= 0 || v > 3650)) {
    throw new BadRequestException('Aging buckets are up to eight whole numbers of days, e.g. 30,60,90,120');
  }
  for (let i = 1; i < values.length; i++) {
    if (values[i] <= values[i - 1]) throw new BadRequestException('Aging buckets must rise, e.g. 30,60,90,120');
  }
  return values;
}

/**
 * The column labels. By due date, the first column is what is not yet due and
 * the ranges count days overdue; by posting date the ranges count days since
 * the document.
 */
export function bucketLabels(buckets: number[], basis: AgingBasis): string[] {
  const ranges = buckets.map((b, i) => `${i === 0 ? (basis === 'DUE_DATE' ? 1 : 0) : buckets[i - 1] + 1}–${b}`);
  return [...(basis === 'DUE_DATE' ? ['Not due'] : []), ...ranges, `Over ${buckets[buckets.length - 1]}`];
}

/** Whole days from `from` to `to` (dates only). */
export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const b = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.round((b - a) / 86_400_000);
}

/**
 * The column a document falls in: by due date, days overdue on `today` (its
 * document date when it has no due date); by posting date, days since the
 * document. Returns the index into bucketLabels and the age in days.
 */
export function bucketOf(
  doc: { documentDate: Date; dueDate: Date | null },
  today: Date,
  buckets: number[],
  basis: AgingBasis,
): { index: number; days: number } {
  if (basis === 'DUE_DATE') {
    const days = daysBetween(doc.dueDate ?? doc.documentDate, today);
    if (days <= 0) return { index: 0, days };
    const at = buckets.findIndex((b) => days <= b);
    return { index: at === -1 ? buckets.length + 1 : at + 1, days };
  }
  const days = Math.max(0, daysBetween(doc.documentDate, today));
  const at = buckets.findIndex((b) => days <= b);
  return { index: at === -1 ? buckets.length : at, days };
}
