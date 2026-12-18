import { describe, expect, it } from 'vitest';
import { addRequestLine, PURPOSES, requestItems, requestProblem } from './material-request';

const product = { id: 'p1', productCode: 'SKU-1', description: 'Widget', uom: 'PCS' };

describe('material request lines', () => {
  it('adds a product once and sends products with quantities', () => {
    const lines = addRequestLine(addRequestLine([], product), product);
    expect(lines).toHaveLength(1);
    expect(requestItems([{ ...lines[0]!, quantity: '12.5' }])).toEqual({ items: [{ productId: 'p1', quantity: 12.5 }], problem: null });
  });

  it('sends a line’s note only when there is one', () => {
    const line = addRequestLine([], product)[0]!;
    expect(requestItems([{ ...line, notes: ' for the new shelf ' }]).items).toEqual([{ productId: 'p1', quantity: 1, notes: 'for the new shelf' }]);
  });

  it('names the problem in the web’s words', () => {
    expect(requestItems([]).problem).toBe('Add at least one product');
    expect(requestItems([{ ...addRequestLine([], product)[0]!, quantity: '0' }]).problem).toBe('SKU-1 — Widget: every line needs a quantity above zero');
    expect(requestProblem('', [])).toBe('Choose the shop the goods are for');
    expect(requestProblem('s1', addRequestLine([], product))).toBeNull();
  });

  it('words the purpose as the web does', () => {
    expect(PURPOSES.map((p) => p.label)).toEqual(['Buy', 'Move from another shop']);
  });
});
