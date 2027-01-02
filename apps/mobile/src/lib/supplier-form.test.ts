import { describe, expect, it } from 'vitest';
import { asSent } from './as-sent';
import { emptySupplier, EMPTY_SUPPLIER, SUPPLIER_ALIKE, supplierBody, supplierEntry, supplierPatch, supplierProblems } from './supplier-form';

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

describe('a change of a supplier', () => {
  const kumar = supplierEntry({ supplierName: 'Kumar Traders', phone: null, email: 'k@kumar.in', isActive: true }, { grade: 'a' });

  it('starts with every field of the form, also an empty one', () => {
    expect(Object.keys(kumar).sort()).toEqual(Object.keys(emptySupplier()).sort());
    expect(kumar).toMatchObject({ phone: '', email: 'k@kumar.in', own: { grade: 'a' } });
  });

  it('marks all that is wrong at once', () => {
    expect(supplierProblems({ ...EMPTY_SUPPLIER, supplierName: 'K', email: 'x@', taxId: '33A' })).toEqual({ supplierName: expect.any(String), email: expect.any(String), taxId: expect.any(String) });
    expect(supplierProblems(kumar)).toEqual({});
    const wrong = { ...kumar, taxId: '33ABCDE1234F1Z5' };
    expect([Object.keys(supplierProblems(wrong)), supplierProblems(wrong, wrong.taxId)]).toEqual([['taxId'], {}]);
    const abroad = { ...kumar, taxId: '201234567K' };
    expect([Object.keys(supplierProblems(abroad)), supplierProblems(abroad, abroad.taxId)]).toEqual([['taxId'], {}]);
  });

  it('sends only what was typed, and null for what was emptied', () => {
    expect(supplierPatch({ phone: ' 98765 ', email: ' ', taxId: '33abcde1234f1z5', own: { grade: 'b' } })).toEqual({ phone: '98765', email: null, taxId: '33ABCDE1234F1Z5' });
    expect(supplierPatch({ isActive: false })).toEqual({ isActive: false });
  });

  it('is known again when the server has tidied it', () => {
    const sent = { ...kumar, supplierName: 'Kumar & Sons ', email: 'Office@Kumar.in', own: { grade: 'b', size: null } };
    const now = { ...kumar, supplierName: 'Kumar & Sons', email: 'office@kumar.in', own: { grade: 'b' } };
    expect(asSent(now, sent, SUPPLIER_ALIKE)).toEqual(sent);
  });
});
