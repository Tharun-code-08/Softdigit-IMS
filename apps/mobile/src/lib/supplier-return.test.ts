import { describe, expect, it } from 'vitest';
import { REASONS, returnItems, supplierReturnBody, supplierReturnProblem, type ReturnLine, type SupplierReturnForm } from './supplier-return';

const line: ReturnLine = { grItemId: 'g1', label: 'SKU-1', received: 10, enabled: true, quantity: '', reason: 'DAMAGED' };
const form = (over: Partial<SupplierReturnForm> = {}): SupplierReturnForm => ({ goodsReceiptId: 'gr1', returnDate: '2026-12-18', supplierRef: '', internalCcEmail: '', remarks: '', ...over });

describe('supplier return lines', () => {
  it('sends only the picked lines with a quantity, with their reason', () => {
    expect(returnItems([line, { ...line, grItemId: 'g2', quantity: '2', reason: 'EXPIRED' }])).toEqual({ items: [{ goodsReceiptItemId: 'g2', returnQty: 2, reasonCode: 'EXPIRED' }], problem: null });
  });

  it('ignores a line that is not picked, even with a quantity typed', () => {
    expect(returnItems([{ ...line, quantity: '3', enabled: false }]).problem).toBe('Select at least one goods receipt line');
  });

  it('refuses more than was received, nothing at all, and missing serials', () => {
    expect(returnItems([{ ...line, quantity: '11' }]).problem).toBe('SKU-1: only 10 were received.');
    expect(returnItems([line]).problem).toBe('Select at least one goods receipt line');
    expect(returnItems([{ ...line, quantity: '2', serialised: true, serials: ['A'] }]).problem).toMatch(/scan 2 serials/);
    expect(returnItems([{ ...line, quantity: '1', serialised: true, serials: ['A'] }]).items).toEqual([{ goodsReceiptItemId: 'g1', returnQty: 1, reasonCode: 'DAMAGED', serialNumbers: ['A'] }]);
  });

  it('uses the web’s reason names', () => {
    expect(REASONS.map((r) => r.label)).toEqual(['Damaged', 'Wrong Item', 'Expired', 'Excess']);
  });
});

describe('the rest of the return form', () => {
  it('needs a posted goods receipt, a date that is not in the future, and a valid CC email', () => {
    expect(supplierReturnProblem(form({ goodsReceiptId: '' }), '2026-12-18')).toBe('Select a posted goods receipt');
    expect(supplierReturnProblem(form({ returnDate: '2026-12-19' }), '2026-12-18')).toBe('Return date cannot be in the future');
    expect(supplierReturnProblem(form({ internalCcEmail: 'buyer@' }), '2026-12-18')).toMatch(/CC email/);
    expect(supplierReturnProblem(form({ internalCcEmail: 'buyer@company.com' }), '2026-12-18')).toBeNull();
  });

  it('sends the date, the supplier reference, the CC email and remarks only when given', () => {
    const items = [{ goodsReceiptItemId: 'g1', returnQty: 1, reasonCode: 'DAMAGED' as const }];
    expect(supplierReturnBody(form(), items)).toEqual({ goodsReceiptId: 'gr1', returnDate: '2026-12-18', items });
    expect(supplierReturnBody(form({ supplierRef: ' R-9 ', remarks: ' broken ', internalCcEmail: ' a@b.co ' }), items)).toEqual({ goodsReceiptId: 'gr1', returnDate: '2026-12-18', supplierRef: 'R-9', remarks: 'broken', internalCcEmail: 'a@b.co', items });
  });
});
