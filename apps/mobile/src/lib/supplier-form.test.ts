import { describe, expect, it } from 'vitest';
import { EMPTY_SUPPLIER, supplierBody } from './supplier-form';

describe('supplier form', () => {
  it('sends what is filled in, in the server’s format', () => {
    expect(supplierBody({ ...EMPTY_SUPPLIER, supplierName: ' Kumar Traders ', taxId: '33abcde1234f1z5', contactPerson: 'Kumar' }, false)).toEqual({
      body: { supplierName: 'Kumar Traders', taxId: '33ABCDE1234F1Z5', contactPerson: 'Kumar' },
      problem: null,
    });
  });

  it('clears emptied fields on an edit, and names the first problem', () => {
    expect(supplierBody({ ...EMPTY_SUPPLIER, supplierName: 'Kumar Traders' }, true).body).toMatchObject({ phone: null, taxId: null });
    expect(supplierBody(EMPTY_SUPPLIER, false).problem).toMatch(/name/);
    expect(supplierBody({ ...EMPTY_SUPPLIER, supplierName: 'Kumar', email: 'x@' }, false).problem).toMatch(/email/);
    expect(supplierBody({ ...EMPTY_SUPPLIER, supplierName: 'Kumar', taxId: '33A' }, false).problem).toMatch(/GSTIN/);
  });
});
