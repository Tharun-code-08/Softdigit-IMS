import { describe, expect, it } from 'vitest';
import { buildBatchRemark, buildGiRemarks } from './goods-issue';

describe('goods issue remarks', () => {
  it('records the batch typed on each line by product code', () => {
    expect(
      buildBatchRemark([
        { productId: 'p1', productLabel: 'SKU-1 — Widget', batch: ' B-17 ' },
        { productId: 'p2', productLabel: 'SKU-2 — Bolt', batch: '' },
        { productId: 'p3', productLabel: '', batch: 'B-9' },
        { productId: '', productLabel: '', batch: 'orphan' },
      ]),
    ).toBe('Batch: SKU-1 B-17; p3 B-9');
  });

  it('adds nothing when no line has a batch', () => {
    expect(buildBatchRemark([{ productId: 'p1', productLabel: 'SKU-1 — Widget', batch: '  ' }])).toBe('');
  });

  it('keeps the reference and notes format', () => {
    expect(buildGiRemarks('SO-12', ' urgent ')).toBe('Reference: SO-12\nurgent');
  });
});
