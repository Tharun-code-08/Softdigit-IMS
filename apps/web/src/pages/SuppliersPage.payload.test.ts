import { describe, expect, it } from 'vitest';
import type { Supplier } from '@/hooks/use-suppliers';
import { emptyForm, formFromSupplier, formToPayload, formToUpdatePayload } from './SuppliersPage';

// The supplier form no longer has the GSTIN, PAN, TDS section or payment terms (Compliance and Accounting keep them).
// None of them may be in a payload: an edit that sent them as null would wipe them, and a supplier with no TDS
// section stops deducting TDS on its bills without anyone being told.

const MOVED = ['taxId', 'vatNumber', 'tdsSectionId', 'paymentTerms'];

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
  it('has none of the moved fields', () => {
    for (const key of MOVED) expect(Object.keys(emptyForm())).not.toContain(key);
    for (const key of MOVED) expect(Object.keys(formFromSupplier(supplier))).not.toContain(key);
  });

  it('a create sends none of them, and no longer defaults the payment terms to Net 30', () => {
    const payload = formToPayload({ ...emptyForm(), supplierName: 'Mill Co', contactPerson: 'Ravi', email: 'r@example.com', phone: '1' });
    expect(payload.supplierName).toBe('Mill Co');
    for (const key of MOVED) expect(key in payload).toBe(false);
  });

  it('an edit of a supplier that has them sends none of them, so it cannot clear them', () => {
    const payload = formToUpdatePayload(formFromSupplier(supplier));
    expect(payload).toMatchObject({ supplierName: 'Mill Co', contactPerson: 'Ravi', rating: 4 });
    for (const key of MOVED) expect(key in payload).toBe(false);
  });
});
