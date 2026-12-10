import { describe, expect, it } from 'vitest';
import type { Supplier } from '@/hooks/use-suppliers';
import { emptyForm, formFromSupplier, formToPayload, formToUpdatePayload } from './SuppliersPage';

// The supplier form has the GSTIN and PAN again (both ways: here and in Compliance) but still not the TDS section or
// the payment terms (Compliance and Accounting keep those). Those two may not be in a payload: an edit that sent them
// as null would wipe them, and a supplier with no TDS section stops deducting TDS on its bills without anyone being told.

const MOVED = ['tdsSectionId', 'paymentTerms'];

const supplier = {
  id: 's1',
  supplierCode: 'S-1',
  supplierName: 'Mill Co',
  taxId: '27AAPFU0939F1ZV',
  vatNumber: 'AAPFU0939F',
  tdsSectionId: 't1',
  paymentTerms: 'Net 45',
  categories: ['Cloth'],
  contactPerson: 'Ravi',
  email: 'ravi@example.com',
  phone: '9876543210',
  rating: 4,
} as unknown as Supplier;

describe('supplier form payloads', () => {
  it('has the GSTIN and PAN, and none of the TDS section and payment terms', () => {
    expect(formFromSupplier(supplier)).toMatchObject({ taxId: '27AAPFU0939F1ZV', vatNumber: 'AAPFU0939F' });
    for (const key of MOVED) expect(Object.keys(emptyForm())).not.toContain(key);
    for (const key of MOVED) expect(Object.keys(formFromSupplier(supplier))).not.toContain(key);
  });

  it('a create sends the GSTIN and PAN in upper case, and none of the moved fields (no "Net 30" default either)', () => {
    const payload = formToPayload({ ...emptyForm(), supplierName: 'Mill Co', taxId: '27aapfu0939f1zv', vatNumber: 'aapfu0939f', contactPerson: 'Ravi', email: 'r@example.com', phone: '1' });
    expect(payload).toMatchObject({ supplierName: 'Mill Co', taxId: '27AAPFU0939F1ZV', vatNumber: 'AAPFU0939F' });
    for (const key of MOVED) expect(key in payload).toBe(false);
  });

  it('an edit keeps the GSTIN and PAN it shows, clears them when blanked, and never sends the moved fields', () => {
    const payload = formToUpdatePayload(formFromSupplier(supplier));
    expect(payload).toMatchObject({ supplierName: 'Mill Co', contactPerson: 'Ravi', rating: 4, taxId: '27AAPFU0939F1ZV', vatNumber: 'AAPFU0939F' });
    for (const key of MOVED) expect(key in payload).toBe(false);
    expect(formToUpdatePayload({ ...formFromSupplier(supplier), taxId: ' ', vatNumber: '' })).toMatchObject({ taxId: null, vatNumber: null });
  });
});
