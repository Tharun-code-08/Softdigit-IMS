import { bucketLabels, bucketOf, parseBuckets } from './aging-rules';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('aging rules', () => {
  it('reads bucket boundaries, refusing ones that do not rise', () => {
    expect(parseBuckets(undefined)).toEqual([30, 60, 90, 120]);
    expect(parseBuckets('15,45')).toEqual([15, 45]);
    expect(() => parseBuckets('60,30')).toThrow(/must rise/);
    expect(() => parseBuckets('0,30')).toThrow(/whole numbers/);
  });

  it('labels the columns by basis', () => {
    expect(bucketLabels([30, 60], 'DUE_DATE')).toEqual(['Not due', '1–30', '31–60', 'Over 60']);
    expect(bucketLabels([30, 60], 'POSTING_DATE')).toEqual(['0–30', '31–60', 'Over 60']);
  });

  it('puts documents in buckets by days overdue, or by days since the document', () => {
    const today = d('2026-11-15');
    const buckets = [30, 60];
    expect(bucketOf({ documentDate: d('2026-11-01'), dueDate: d('2026-12-01') }, today, buckets, 'DUE_DATE')).toEqual({ index: 0, days: -16 });
    expect(bucketOf({ documentDate: d('2026-09-01'), dueDate: d('2026-10-01') }, today, buckets, 'DUE_DATE')).toEqual({ index: 2, days: 45 });
    expect(bucketOf({ documentDate: d('2026-06-01'), dueDate: null }, today, buckets, 'DUE_DATE')).toEqual({ index: 3, days: 167 });
    expect(bucketOf({ documentDate: d('2026-11-01'), dueDate: d('2026-12-01') }, today, buckets, 'POSTING_DATE')).toEqual({ index: 0, days: 14 });
    expect(bucketOf({ documentDate: d('2026-08-01'), dueDate: null }, today, buckets, 'POSTING_DATE')).toEqual({ index: 2, days: 106 });
  });
});
