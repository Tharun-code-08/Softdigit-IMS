import { describe, expect, it } from 'vitest';
import { exportPortOf } from './eway-bill-port';

// Slice 9.3b: an export's e-way bill goes to the port, so its panel says which.

describe('exportPortOf', () => {
  it("names an export's port and the state it is in", () => {
    expect(exportPortOf({ subType: 'EXPORT', toAddress1: 'Chennai Port, Rajaji Salai', toPlace: 'Chennai', toPincode: '600001', actualToStateCode: '33' })).toBe(
      'Chennai Port, Rajaji Salai, Chennai 600001, Tamil Nadu (33)',
    );
    expect(exportPortOf({ subType: 'EXPORT', toAddress1: 'Port of export Chennai', toPlace: null, toPincode: '600001', actualToStateCode: null })).toBe('Port of export Chennai, 600001');
  });

  it('is null for any other bill', () => {
    expect(exportPortOf({ subType: 'SUPPLY', toAddress1: '4 Residency Road', toPlace: 'Bengaluru', toPincode: '560025', actualToStateCode: '29' })).toBeNull();
    expect(exportPortOf({ subType: null, toAddress1: null, toPlace: null, toPincode: null, actualToStateCode: null })).toBeNull();
  });
});
