import { describe, expect, it } from 'vitest';
import { addQuantity, scanAdds } from './scan-add';

const pen = { productCode: 'PEN-1', uom: 'PCS', isActive: true };
const found = { found: true as const, barcode: '890', duplicate: false, product: pen };

describe('scanAdds', () => {
  it('adds one for a plain code and the pieces for a pack', () => {
    expect(scanAdds(found)).toEqual({ kind: 'add', product: pen, quantity: 1, pack: null, message: 'PEN-1 +1' });
    expect(scanAdds({ ...found, unit: { code: 'BOX', factor: 12 } })).toEqual({ kind: 'add', product: pen, quantity: 12, pack: '1 box = 12 pcs', message: 'PEN-1 +12 (1 box = 12 pcs)' });
    expect(scanAdds({ ...found, unit: null })).toMatchObject({ quantity: 1 });
  });

  it('refuses a switched-off product, a variant parent and a pack without a size', () => {
    expect(scanAdds({ ...found, product: { ...pen, isActive: false } })).toMatchObject({ kind: 'refused', reason: 'switched-off' });
    expect(scanAdds(found, true)).toMatchObject({ kind: 'refused', reason: 'variant-parent' });
    expect(scanAdds({ ...found, product: { ...pen, isTemplate: true } })).toMatchObject({ kind: 'refused', reason: 'variant-parent' });
    expect(scanAdds({ ...found, unit: { code: 'BOX', factor: 0 } })).toMatchObject({ kind: 'refused', reason: 'bad-pack' });
  });

  it('passes on an unknown code and ignores a repeat', () => {
    expect(scanAdds({ found: false, barcode: '1', duplicate: false })).toEqual({ kind: 'unknown', barcode: '1', policy: 'ASK' });
    expect(scanAdds({ ...found, duplicate: true })).toEqual({ kind: 'repeat' });
  });

  it('adds decimals cleanly', () => {
    expect(addQuantity('0.1', 0.2)).toBe(0.3);
    expect(addQuantity('', 12)).toBe(12);
    expect(addQuantity(5, 12)).toBe(17);
    expect(addQuantity('0.1236', 0.2)).toBe(0.3236);
  });
});
