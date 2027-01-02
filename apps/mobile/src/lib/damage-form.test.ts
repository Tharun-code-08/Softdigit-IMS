import { describe, expect, it } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { knownStock, normalizeProduct } from '@/lib/product-record';
import { damageBody, damageProblems, emptyDamage, isEmptyDamage, scannedDamage, withGoods, type DamageForm } from './damage-form';

const TODAY = '2027-01-02';
const rice = normalizeProduct({ id: 'p1', productCode: 'RICE1', description: 'Basmati', uom: 'KG', isSerialised: true });
const filled = (more: Partial<DamageForm> = {}): DamageForm => ({ ...emptyDamage('s1'), product: rice, quantity: '2', ...more });

describe('a damage report', () => {
  it('marks everything that is missing at once', () => {
    expect(damageProblems({ ...emptyDamage(''), quantity: 'x', reason: 'Other' }, true)).toEqual({
      shopId: 'Choose the shop where the stock was damaged', product: 'Search for the damaged product and select it', quantity: 'Enter a quantity greater than 0', otherReason: 'Describe what happened to the stock',
    });
    expect(damageProblems(filled(), false)).toEqual({});
  });

  it('names the serial numbers where the company uses them', () => {
    expect(damageProblems(filled({ serials: ['S1'] }), true)).toEqual({ serials: 'RICE1: scan 2 serials (1 so far).' });
    expect(damageBody(filled({ serials: ['S1', 'S2'] }), { today: TODAY, serialsOn: true })?.serialNumbers).toEqual(['S1', 'S2']);
    expect(damageBody(filled({ serials: ['S1', 'S2'] }), { today: TODAY, serialsOn: false })).not.toHaveProperty('serialNumbers');
  });

  it('sends the reason in the words of the person where it is another one', () => {
    expect(damageBody(filled({ reason: 'Other', otherReason: ' Rats ', remarks: ' Back room ' }), { today: TODAY, serialsOn: false })).toEqual({ damageDate: TODAY, shopId: 's1', productId: 'p1', damagedQuantity: 2, reason: 'Rats', remarks: 'Back room' });
    expect(damageBody(filled({ otherReason: 'stale' }), { today: TODAY, serialsOn: false })).toMatchObject({ reason: 'Broken' });
    expect(damageBody(emptyDamage('s1'), { today: TODAY, serialsOn: false })).toBeNull();
  });

  it('takes the pieces of a box that is scanned, and leaves the number that was typed for one piece', () => {
    const scanned = { id: 'p2', productCode: 'PEN', description: 'Blue pen', uom: 'PCS', category: '', purchasePrice: 5, sellingPrice: 8, isActive: true };
    const box = { ...filled({ serials: ['S1'] }), ...scannedDamage(scanned, 12) };
    expect(damageBody(box, { today: TODAY, serialsOn: false })).toMatchObject({ productId: 'p2', damagedQuantity: 12 });
    expect(box.serials).toEqual([]);
    expect(knownStock(box.product!, 's1')).toBeNull();
    expect({ ...filled({ quantity: '3' }), ...scannedDamage(scanned, 1) }.quantity).toBe('3');
  });

  it('takes the number of a box away with its product, and leaves one that was typed', () => {
    const none = { product: null, serials: [] };
    expect(withGoods(none, '12', '12')).toEqual({ ...none, quantity: '1' });
    expect([withGoods(none, '10', '12'), withGoods(none, '12', null), withGoods({ ...none, quantity: '24' }, '12', '12')]).toEqual([none, none, { ...none, quantity: '24' }]);
  });

  it('is worth keeping once something is chosen or typed, and comes back from an older draft', () => {
    expect([isEmptyDamage(emptyDamage('s1')), isEmptyDamage(filled()), isEmptyDamage({ ...emptyDamage('s1'), remarks: 'x' })]).toEqual([true, false, false]);
    const { serials: _none, ...older } = filled();
    expect(restoredValues(emptyDamage(''), older)).toEqual(filled());
  });
});
