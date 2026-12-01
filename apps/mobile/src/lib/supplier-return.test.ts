import { describe, expect, it } from 'vitest';
import { returnItems, type ReturnLine } from './supplier-return';

const line: ReturnLine = { grItemId: 'g1', label: 'SKU-1', received: 10, quantity: '', reason: 'DAMAGED' };

describe('supplier return lines', () => {
  it('sends only the lines with a quantity, with their reason', () => {
    expect(returnItems([line, { ...line, grItemId: 'g2', quantity: '2', reason: 'EXPIRED' }])).toEqual({ items: [{ goodsReceiptItemId: 'g2', returnQty: 2, reasonCode: 'EXPIRED' }], problem: null });
  });

  it('refuses more than was received, nothing at all, and missing serials', () => {
    expect(returnItems([{ ...line, quantity: '11' }]).problem).toBe('SKU-1: only 10 were received.');
    expect(returnItems([line]).problem).toMatch(/how many/);
    expect(returnItems([{ ...line, quantity: '2', serialised: true, serials: ['A'] }]).problem).toMatch(/scan 2 serials/);
    expect(returnItems([{ ...line, quantity: '1', serialised: true, serials: ['A'] }]).items).toEqual([{ goodsReceiptItemId: 'g1', returnQty: 1, reasonCode: 'DAMAGED', serialNumbers: ['A'] }]);
  });
});
