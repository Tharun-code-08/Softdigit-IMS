import { nextFix, parseFix, withFix } from './intake-questions';

const DOC = '11111111-1111-4111-8111-111111111111';
const PRODUCT = '22222222-2222-4222-8222-222222222222';
const bill = { supplier: { name: 'Kumar', gstin: null, phone: null, address: null }, lines: [{ name: 'Pen', quantity: 10, rate: 8 }, { name: 'Eraser', quantity: 5, rate: 3 }] } as never;
const matches = { kind: 'PURCHASE_BILL', supplier: { id: 's', suggestions: [] }, lines: [{ productId: 'p', suggestions: [] }, { productId: null, suggestions: [{ productId: PRODUCT, score: 0.8, label: 'Camlin Eraser (ERS01)' }] }], totals: { subtotal: 95, tax: 0, total: 95 } } as never;
const error = (code: string, line?: number) => ({ code, severity: 'error' as const, message: code, ...(line ? { line } : {}) });
const records = { suppliers: [], customers: [] };

describe('questions about a bill', () => {
  it('offers the close products and adding a new one, and reads the tap back', () => {
    const question = nextFix(DOC, bill, matches, [error('product_unmatched', 2)], records)!;
    expect(question.text).toContain('Eraser');
    expect(question.options.map((o) => parseFix(o.id))).toEqual([
      { documentId: DOC, answer: { field: 'product', line: 2, value: PRODUCT } },
      { documentId: DOC, answer: { field: 'product', line: 2, value: 'new' } },
    ]);
  });
  it('asks before recording other totals than the paper’s, and nothing about a bill entered twice', () => {
    expect(nextFix(DOC, bill, matches, [error('total_mismatch')], records)!.options[0]!.title).toContain('95');
    expect(nextFix(DOC, bill, matches, [error('duplicate_bill'), error('product_unmatched', 2)], records)).toBeNull();
  });
  it('keeps earlier answers beside the new one, and drops a line that is not there', () => {
    const one = withFix({}, { field: 'product', line: 1, value: PRODUCT }, 2);
    expect(withFix(one, { field: 'product', line: 2, value: 'new' }, 2)).toEqual({ lineProducts: [PRODUCT, null], newProducts: [false, true] });
    expect(withFix(one, { field: 'product', line: 9, value: 'new' }, 2)).toBe(one);
  });
  it('reads only its own ids', () => {
    for (const id of ['wi:ok:' + DOC, `wi:fix:${DOC}:price:1:new`, `wi:fix:${DOC}:product:1:drop table`, '']) expect(parseFix(id)).toBeNull();
  });
});
