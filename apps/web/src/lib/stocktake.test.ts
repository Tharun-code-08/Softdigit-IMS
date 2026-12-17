import { describe, expect, it } from 'vitest';
import { difference, quantityToSave, totals, type CountLine } from './stocktake';

const line = (over: Partial<CountLine> = {}): CountLine => ({ id: 'i', productId: 'p', countedQty: 0, expectedQty: null, countedAt: null, flag: null, recountRequired: false, ...over });
const counted = (countedQty: number, expectedQty: number | null, unitCost = 10) => line({ countedQty, expectedQty, unitCost, countedAt: '2026-12-17T10:00:00Z' });

describe('stock count figures', () => {
  it('has no difference for an uncounted line or a hidden system figure', () => {
    expect(difference(line({ expectedQty: 5 }))).toBeNull();
    expect(difference(counted(3, null))).toBeNull();
    expect(difference(counted(0.3, 0.1))).toBe(0.2);
  });

  it('totals matched, short and over, with values at cost', () => {
    expect(totals([counted(5, 5), counted(3, 5), counted(9, 5), line()])).toEqual({ matched: 1, short: 1, over: 1, uncounted: 1, shortValue: 20, overValue: 40 });
  });

  it('never saves an empty box as zero, or an unchanged count again', () => {
    expect(quantityToSave('', line())).toBeNull();
    expect(quantityToSave('  ', counted(4, null))).toBeNull();
    expect(quantityToSave('-1', line())).toBeNull();
    expect(quantityToSave('4', counted(4, null))).toBeNull();
    expect(quantityToSave('0', line())).toBe(0);
    expect(quantityToSave('5', counted(4, null))).toBe(5);
  });
});
