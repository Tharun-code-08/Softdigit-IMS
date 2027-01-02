import { describe, expect, it } from 'vitest';
import { addQuantity, notHere, scanAdds } from './scan-add';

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

  it('never counts a pack as one piece when the phone does not know how many are in it', () => {
    const end = scanAdds({ ...found, unit: { code: '', factor: 0, isUnknown: true } });
    expect(end).toMatchObject({ kind: 'refused', reason: 'bad-pack', message: 'PEN-1: this is a pack, and how many are in it is not on this phone. Scan one piece or type the number.' });
  });

  it('does not call a code unknown that is only not on the phone', () => {
    expect(notHere('890')).toEqual({ kind: 'not-here', barcode: '890', message: 'Not on this phone: 890. It may be new. Scan it again when you have a signal.' });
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

  it('keeps as many decimals of a pack as the business takes: a shop three, a guest house four', () => {
    const sachet = { ...found, unit: { code: 'SACHET', factor: 0.0125 } };
    expect([scanAdds(sachet), scanAdds(sachet, undefined, 4)]).toMatchObject([{ kind: 'add', quantity: 0.013 }, { kind: 'add', quantity: 0.0125 }]);
  });
});
