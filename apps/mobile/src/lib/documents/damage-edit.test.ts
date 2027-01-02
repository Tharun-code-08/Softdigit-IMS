import { describe, expect, it } from 'vitest';
import { DAMAGE_SAME, DAMAGE_STANDS, damageEdit, damageEditProblems, damagePatch, type DamageEdit } from '@/lib/documents/damage-edit';
import { withTyped } from '@/lib/kit/form-values';
import { normalizeProduct } from '@/lib/product-record';

const phone = normalizeProduct({ id: 'phone', productCode: 'PHONE', description: 'Phone', uom: 'PCS', isSerialised: true });
const pen = normalizeProduct({ id: 'pen', productCode: 'PEN', description: 'Blue pen', uom: 'PCS', stockByShop: { s1: 40 } });
const saved = (reason = 'Broken'): DamageEdit => damageEdit({ product: phone, damagedQuantity: 2, reason, remarks: null, serialNumbers: ['S1', 'S2'] });

describe('a saved report in the form', () => {
  it('has the reasons of the list, and any other one in the words it was written in', () => {
    expect(saved()).toEqual({ product: phone, quantity: '2', reason: 'Broken', otherReason: '', remarks: '', serials: ['S1', 'S2'] });
    expect([saved('Rats'), saved('broken')].map(({ reason, otherReason }) => [reason, otherReason])).toEqual([['Other', 'Rats'], ['Other', 'broken']]);
  });

  it('is not changed by choosing the same product once more', () => {
    expect(withTyped(saved(), {}, { product: { ...phone, stockByShop: { s1: 3 } } }, DAMAGE_SAME)).toEqual({});
  });
});

describe('what a change sends', () => {
  it('is only what was changed', () => {
    const now = saved();
    expect(damagePatch({}, now)).toEqual({});
    expect(damagePatch({ quantity: '1', serials: ['S2'] }, { ...now, quantity: '1', serials: ['S2'] })).toEqual({ damagedQuantity: 1, serialNumbers: ['S2'] });
    expect(damagePatch({ remarks: ' ' }, now)).toEqual({ remarks: '' });
  });

  it('takes the serial numbers of the product before away with it', () => {
    expect(damagePatch({ product: pen, serials: [] }, { ...saved(), product: pen, serials: [] })).toEqual({ productId: 'pen', serialNumbers: [] });
  });

  it('has the reason in the words of the person where it is another one', () => {
    expect(damagePatch({ reason: 'Other', otherReason: ' Rats ' }, { ...saved(), reason: 'Other', otherReason: ' Rats ' })).toEqual({ reason: 'Rats' });
    expect(damagePatch({ reason: 'Expired' }, { ...saved('Rats'), reason: 'Expired' })).toEqual({ reason: 'Expired' });
  });
});

describe('what is wrong with a change', () => {
  it('is looked for in the goods only once they were touched', () => {
    const without = { ...saved(), serials: [] };
    expect(damageEditProblems('s1', without, { remarks: 'x' }, true)).toEqual({});
    expect(damageEditProblems('s1', without, { serials: [] }, true)).toEqual({ serials: 'PHONE: scan 2 serials (0 so far).' });
    expect(damageEditProblems('s1', { ...without, product: null }, { product: null }, true)).toEqual({ product: 'Search for the damaged product and select it' });
    expect(damageEditProblems('s1', { ...saved('Rats'), otherReason: ' ' }, { otherReason: ' ' }, true)).toEqual({ otherReason: 'Describe what happened to the stock' });
  });
});

describe('after a lost answer', () => {
  it('is found again in another writing, and not with other goods', () => {
    expect([DAMAGE_STANDS.quantity!('2.0', '2'), DAMAGE_STANDS.quantity!('2', '3'), DAMAGE_STANDS.serials!(['S2', 'S1'], ['S1', 'S2']), DAMAGE_STANDS.serials!(['S1'], ['S1', 'S2']), DAMAGE_STANDS.product!(pen, phone)]).toEqual([true, false, true, false, false]);
  });
});
