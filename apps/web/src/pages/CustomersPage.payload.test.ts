import { describe, expect, it } from 'vitest';
import { buildCustomerPayload, buildCustomerUpdatePayload, emptyForm } from './CustomersPage';

// The customer form no longer has the GSTIN and PAN (Compliance keeps them). Neither payload may carry them: an edit
// that sent them as null would wipe a customer's GSTIN, and it would then be billed as B2C.

const filled = () => ({
  ...emptyForm(),
  customerName: ' Asha Stores ',
  email: 'asha@example.com',
  phone: '9876543210',
  street: '1 Main Road',
  city: 'Pune',
  state: 'Maharashtra',
  postalCode: '411001',
});

describe('customer form payloads', () => {
  it('has no GSTIN or PAN field', () => {
    expect(Object.keys(emptyForm())).not.toEqual(expect.arrayContaining(['taxId']));
    expect(Object.keys(emptyForm())).not.toEqual(expect.arrayContaining(['pan']));
  });

  it('a create does not send the GSTIN or PAN', () => {
    const payload = buildCustomerPayload(filled(), 'shop-1');
    expect(payload).toMatchObject({ shopId: 'shop-1', customerName: 'Asha Stores', email: 'asha@example.com', isActive: true });
    expect('taxId' in payload).toBe(false);
    expect('pan' in payload).toBe(false);
  });

  it('an edit does not send the GSTIN or PAN, so it cannot clear them', () => {
    const payload = buildCustomerUpdatePayload({ ...filled(), email: '' }, false);
    expect(payload).toEqual({ customerName: 'Asha Stores', email: null, phone: '9876543210', street: '1 Main Road', city: 'Pune', state: 'Maharashtra', postalCode: '411001' });
    expect('taxId' in payload).toBe(false);
    expect('pan' in payload).toBe(false);
  });

  it('sends the group, territory and sales person only while customer groups are on', () => {
    const form = { ...filled(), customerGroupId: 'g1', territoryId: '', salesPersonId: 'sp1' };
    expect(buildCustomerUpdatePayload(form, true)).toMatchObject({ customerGroupId: 'g1', territoryId: null, salesPersonId: 'sp1' });
    expect('customerGroupId' in buildCustomerUpdatePayload(form, false)).toBe(false);
  });
});
