import { describe, expect, it } from 'vitest';
import { mrpLine } from './mrp';

describe('mrpLine', () => {
  it('prints the MRP with the all-taxes note, and nothing for a product without one', () => {
    expect(mrpLine({ mrp: 120 })).toBe('MRP ₹120.00 (incl. of all taxes)');
    expect(mrpLine({ mrp: '99.5' })).toBe('MRP ₹99.50 (incl. of all taxes)');
    expect(mrpLine({ mrp: null })).toBeNull();
    expect(mrpLine({})).toBeNull();
  });
});
