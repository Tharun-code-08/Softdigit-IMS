import { formatPlaceOfSupply, GST_STATES, gstStateCode, gstStateName, isGstStateCode } from './gst-states';

describe('GST states', () => {
  it('lists every state and union territory once, with two-digit codes', () => {
    const codes = GST_STATES.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((c) => /^\d{2}$/.test(c))).toBe(true);
    // 01 to 38 and Other Territory (97).
    expect(codes).toHaveLength(39);
    expect(GST_STATES.filter((s) => s.legacy).map((s) => s.code)).toEqual(['25', '28']);
  });

  it('reads a state from its code, abbreviation, name or a common other spelling', () => {
    expect(gstStateCode('29')).toBe('29');
    expect(gstStateCode('7')).toBe('07');
    expect(gstStateCode('KA')).toBe('29');
    expect(gstStateCode(' karnataka ')).toBe('29');
    expect(gstStateCode('TAMIL NADU')).toBe('33');
    expect(gstStateCode('Jammu & Kashmir')).toBe('01');
    expect(gstStateCode('J&K')).toBe('01');
    expect(gstStateCode('Orissa')).toBe('21');
    expect(gstStateCode('Pondicherry')).toBe('34');
    expect(gstStateCode('New Delhi')).toBe('07');
    expect(gstStateCode('Daman & Diu')).toBe('26');
    expect(gstStateCode('Andhra Pradesh')).toBe('37');
    expect(gstStateCode('AP')).toBe('37');
    expect(gstStateCode('Telangana')).toBe('36');
  });

  it('is null for what is not a state', () => {
    expect(gstStateCode('California')).toBeNull();
    expect(gstStateCode('99')).toBeNull();
    expect(gstStateCode('')).toBeNull();
    expect(gstStateCode(null)).toBeNull();
  });

  it('formats a place of supply with its name', () => {
    expect(formatPlaceOfSupply('29')).toBe('Karnataka (29)');
    expect(formatPlaceOfSupply('97')).toBe('Other Territory (97)');
    expect(formatPlaceOfSupply('99')).toBe('99');
    expect(formatPlaceOfSupply(null)).toBeNull();
    expect(gstStateName('33')).toBe('Tamil Nadu');
    // Old GSTINs still name their state.
    expect(isGstStateCode('25')).toBe(true);
    expect(isGstStateCode('00')).toBe(false);
  });
});
