import { describe, expect, it } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { normalizeProduct } from '@/lib/product-record';
import { damageBody, damageProblems, emptyDamage, isEmptyDamage, type DamageForm } from './damage-form';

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

  it('is worth keeping once something is chosen or typed, and comes back from an older draft', () => {
    expect([isEmptyDamage(emptyDamage('s1')), isEmptyDamage(filled()), isEmptyDamage({ ...emptyDamage('s1'), remarks: 'x' })]).toEqual([true, false, false]);
    const { serials: _none, ...older } = filled();
    expect(restoredValues(emptyDamage(''), older)).toEqual(filled());
  });
});
