import { describe, expect, it } from 'vitest';
import { addRequestLine, requestItems } from './material-request';

const product = { id: 'p1', productCode: 'SKU-1', description: 'Widget', uom: 'PCS' };

describe('material request lines', () => {
  it('adds a product once and sends products with quantities', () => {
    const lines = addRequestLine(addRequestLine([], product), product);
    expect(lines).toHaveLength(1);
    expect(requestItems([{ ...lines[0], quantity: '12.5' }])).toEqual({ items: [{ productId: 'p1', quantity: 12.5 }], problem: null });
  });

  it('names the problem', () => {
    expect(requestItems([]).problem).toBe('Add the products you need.');
    expect(requestItems([{ ...addRequestLine([], product)[0], quantity: '0' }]).problem).toBe('SKU-1 — Widget: enter a quantity greater than 0.');
  });
});
