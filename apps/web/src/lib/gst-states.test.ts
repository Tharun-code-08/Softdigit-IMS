import { describe, expect, it } from 'vitest';
import { defaultPlaceOfSupply, formatPlaceOfSupply, gstStateCode, PLACE_OF_SUPPLY_STATES, partyGstStateCode, shopGstStateCode, supplyTypeForPlace } from './gst-states';

describe('GST states (web)', () => {
  it('reads states the way the server does', () => {
    expect(gstStateCode('Karnataka')).toBe('29');
    expect(gstStateCode('tamil nadu')).toBe('33');
    expect(gstStateCode('J&K')).toBe('01');
    expect(gstStateCode('Orissa')).toBe('21');
    expect(gstStateCode('7')).toBe('07');
    expect(gstStateCode('California')).toBeNull();
    expect(formatPlaceOfSupply('29')).toBe('Karnataka (29)');
    // The pickers offer the current codes only (not 25 or 28).
    expect(PLACE_OF_SUPPLY_STATES.map((s) => s.code)).not.toContain('25');
    expect(PLACE_OF_SUPPLY_STATES).toHaveLength(37);
  });

  it("supplies a customer at their GSTIN state, else their address's, else the shop's", () => {
    const shop = { taxId: '29AAACW1234K1Z9' };
    expect(defaultPlaceOfSupply({ taxId: '27AABCT1332L1ZE', state: 'Kerala' }, shop)).toBe('27');
    expect(defaultPlaceOfSupply({ taxId: null, state: 'Kerala' }, shop)).toBe('32');
    expect(defaultPlaceOfSupply({ taxId: null, state: null }, shop)).toBe('29');
    expect(partyGstStateCode({ taxId: 'AABCT1332L', state: 'Goa' })).toBe('30');
    expect(shopGstStateCode({ taxId: null, gstRegistration: { stateCode: '33' } })).toBe('33');
  });

  it('is out-of-state when the place of supply is another state', () => {
    const shop = { taxId: '29AAACW1234K1Z9' };
    expect(supplyTypeForPlace(shop, '32')).toBe('INTER_STATE');
    expect(supplyTypeForPlace(shop, '29')).toBe('INTRA_STATE');
    expect(supplyTypeForPlace({ taxId: null }, '32')).toBe('INTRA_STATE');
  });
});
