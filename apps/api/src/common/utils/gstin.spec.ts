import { gstinCheckChar, isValidGstin } from './gstin';

describe('GSTIN validation', () => {
  it('accepts GSTINs with a correct check character', () => {
    // Published sample GSTINs (Maharashtra, Karnataka, Tamil Nadu).
    for (const gstin of ['27AAPFU0939F1ZV', '29AAGCB7383J1Z4', '33AAACH7409R1Z8']) {
      expect({ gstin, valid: isValidGstin(gstin) }).toEqual({ gstin, valid: true });
    }
    expect(isValidGstin(' 27aapfu0939f1zv ')).toBe(true);
  });

  it('rejects a wrong check character, bad shape or unknown state', () => {
    expect(isValidGstin('27AAPFU0939F1ZA')).toBe(false); // check char
    expect(isValidGstin('27AAPFU0939F1Y5')).toBe(false); // 14th char must be Z
    expect(isValidGstin('27AAPF0939F1ZV')).toBe(false); // too short
    expect(isValidGstin('45AAPFU0939F1ZV')).toBe(false); // no such state code
    expect(isValidGstin('')).toBe(false);
    expect(isValidGstin(null)).toBe(false);
  });

  it('computes the check character from the first 14', () => {
    expect(gstinCheckChar('27AAPFU0939F1Z')).toBe('V');
  });
});
