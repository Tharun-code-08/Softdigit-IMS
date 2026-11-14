import { parsePlaceOfSupply, partyGstStateCode, placeOfSupplyFor, shopGstStateCode, supplyTypeFor } from './place-of-supply';

describe('place of supply', () => {
  it("takes a shop's state from its GSTIN, else its GST registration", () => {
    expect(shopGstStateCode({ taxId: '29AAACW1234K1Z9', gstRegistration: { stateCode: '33' } })).toBe('29');
    expect(shopGstStateCode({ taxId: null, gstRegistration: { stateCode: '33' } })).toBe('33');
    expect(shopGstStateCode({ taxId: null })).toBeNull();
    expect(shopGstStateCode(null)).toBeNull();
  });

  it("takes a party's state from its GSTIN, else its address", () => {
    expect(partyGstStateCode({ taxId: '27AABCT1332L1ZE', state: 'Karnataka' })).toBe('27');
    expect(partyGstStateCode({ taxId: null, state: 'Karnataka' })).toBe('29');
    // A tax id that is not a GSTIN (a PAN) says nothing about the state.
    expect(partyGstStateCode({ taxId: 'AABCT1332L', state: 'Kerala' })).toBe('32');
    expect(partyGstStateCode({ taxId: null, state: 'Nowhere' })).toBeNull();
  });

  it('supplies as given, else to the GSTIN state, else the address state, else at the shop', () => {
    const shopState = '29';
    expect(placeOfSupplyFor({ given: '33', customer: { taxId: '27AABCT1332L1ZE' }, shopState })).toBe('33');
    expect(placeOfSupplyFor({ customer: { taxId: '27AABCT1332L1ZE', state: 'Kerala' }, shopState })).toBe('27');
    expect(placeOfSupplyFor({ customer: { taxId: null, state: 'Kerala' }, shopState })).toBe('32');
    expect(placeOfSupplyFor({ customer: { taxId: null, state: null }, shopState })).toBe('29');
    expect(placeOfSupplyFor({ customer: null, shopState: null })).toBeNull();
  });

  it('over the counter, supplies an unregistered buyer at the shop', () => {
    expect(placeOfSupplyFor({ customer: { taxId: null, state: 'Kerala' }, shopState: '29', overTheCounter: true })).toBe('29');
    expect(placeOfSupplyFor({ customer: { taxId: '27AABCT1332L1ZE', state: null }, shopState: '29', overTheCounter: true })).toBe('27');
  });

  it('is in-state when the states match or either is unknown, else out-of-state', () => {
    expect(supplyTypeFor('29', '29')).toBe('INTRA_STATE');
    expect(supplyTypeFor('29', '33')).toBe('INTER_STATE');
    expect(supplyTypeFor('29', '97')).toBe('INTER_STATE');
    expect(supplyTypeFor(null, '33')).toBe('INTRA_STATE');
    expect(supplyTypeFor('29', null)).toBe('INTRA_STATE');
  });

  it('accepts a current state code as a place of supply, and refuses anything else', () => {
    expect(parsePlaceOfSupply(' 33 ')).toBe('33');
    expect(parsePlaceOfSupply('97')).toBe('97');
    expect(parsePlaceOfSupply('')).toBeNull();
    expect(parsePlaceOfSupply(undefined)).toBeNull();
    expect(() => parsePlaceOfSupply('99')).toThrow(/not a GST state code/);
    // Daman and Diu (25) merged into 26 in 2020: no longer a place of supply.
    expect(() => parsePlaceOfSupply('25')).toThrow(/not a GST state code/);
    expect(() => parsePlaceOfSupply('KA')).toThrow(/not a GST state code/);
  });
});
