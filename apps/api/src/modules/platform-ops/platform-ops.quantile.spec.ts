import { quantileFromBuckets } from './platform-ops.service';

describe('quantileFromBuckets', () => {
  const buckets = [
    { le: 0.5, count: 80 },
    { le: 0.1, count: 50 },
    { le: 1, count: 95 },
    { le: Infinity, count: 100 },
  ];

  it('returns the first bucket bound holding the share, whatever order the buckets come in', () => {
    expect(quantileFromBuckets(buckets, 100, 0.5)).toBe(0.1);
    expect(quantileFromBuckets(buckets, 100, 0.8)).toBe(0.5);
    expect(quantileFromBuckets(buckets, 100, 0.95)).toBe(1);
  });

  it('gives no number when the share lies only in the open-ended bucket, or there is no data', () => {
    expect(quantileFromBuckets(buckets, 100, 0.99)).toBeNull();
    expect(quantileFromBuckets([], 0, 0.5)).toBeNull();
    expect(quantileFromBuckets(buckets, 0, 0.5)).toBeNull();
  });
});
