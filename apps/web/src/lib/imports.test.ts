import { describe, expect, it } from 'vitest';
import { billIsImport, supplierAbroad } from './imports';

// Slice 9.4: imports are told as the API tells them.

describe('imports', () => {
  it('tells a supplier outside India by its country, when it has no Indian GSTIN', () => {
    expect(supplierAbroad({ taxId: null, country: 'United States' })).toBe(true);
    expect(supplierAbroad({ taxId: null, country: 'India' })).toBe(false);
    expect(supplierAbroad({ taxId: null, country: 'I.N.' })).toBe(false);
    expect(supplierAbroad({ taxId: '29AAAAA0000A1Z5', country: 'Germany' })).toBe(false);
    // A foreign tax id that starts with digits (a Singapore UEN, a US EIN) is not a GSTIN.
    expect(supplierAbroad({ taxId: '201912345K', country: 'Singapore' })).toBe(true);
    expect(supplierAbroad({ taxId: '12-3456789', country: 'USA' })).toBe(true);
    expect(supplierAbroad({ taxId: null, country: '' })).toBe(false);
    expect(supplierAbroad(undefined)).toBe(false);
  });

  it('makes a bill an import as chosen, else by its currency and supplier', () => {
    expect(billIsImport(null, true, null)).toBe(true);
    expect(billIsImport(null, false, { country: 'Japan' })).toBe(true);
    expect(billIsImport(null, false, { country: 'India' })).toBe(false);
    expect(billIsImport(false, true, { country: 'Japan' })).toBe(false);
    expect(billIsImport(true, false, null)).toBe(true);
  });
});
