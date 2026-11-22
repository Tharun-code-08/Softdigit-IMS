import { gstinCheckChar, isValidGstin, looksLikeGstin } from './gstin';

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

  it('reads a tax id as an Indian GSTIN by its state code and PAN, mistyped at the end or not', () => {
    expect(looksLikeGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(looksLikeGstin('27AAPFU0939F1ZA')).toBe(true); // wrong check character: still a GSTIN, mistyped
    expect(looksLikeGstin(' 27aapfu 0939f1z ')).toBe(true); // short, spaced, lower case
    // Foreign tax ids that start with two digits are not.
    expect(looksLikeGstin('201912345K')).toBe(false); // a Singapore UEN
    expect(looksLikeGstin('12-3456789')).toBe(false); // a US EIN
    expect(looksLikeGstin('DE123456789')).toBe(false);
    expect(looksLikeGstin(null)).toBe(false);
  });
});
