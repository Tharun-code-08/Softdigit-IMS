import { describe, expect, it } from 'vitest';
import { businessProblems, businessRequests, businessStart, normalizeGstin, type BusinessForm, type BusinessRecords } from './business-details';

const fresh: BusinessRecords = { yourName: 'Asha', companyName: '', companyAddress: '', shopAddress: '', gstin: '' };
const running: BusinessRecords = { yourName: 'Asha', companyName: 'Asha Traders', companyAddress: '1 Office Street', shopAddress: '12 Market Road', gstin: '29ABCDE1234F1Z5' };

const edit = (records: BusinessRecords, over: Partial<BusinessForm> = {}): BusinessForm => ({ ...businessStart(records), ...over });
const typed = { businessName: 'Asha Traders', gstin: '29abcde 1234f1z5', address: '12 Market Road' };

describe('the business details', () => {
  it('reads a GSTIN however it was typed', () => {
    expect(normalizeGstin(' 29abcde 1234f1z5 ')).toBe('29ABCDE1234F1Z5');
    expect(businessProblems(edit(fresh, typed), businessStart(fresh))).toEqual({});
  });

  it('wants a business name, and checks what was changed', () => {
    const start = businessStart(running);
    expect(businessProblems(edit(running, { businessName: ' ' }), start).businessName).toMatch(/Enter/);
    expect(businessProblems(edit(running, { gstin: '29ABCDE1234F1Z' }), start).gstin).toMatch(/15/);
    expect(businessProblems(edit(running, { gstin: '' }), start)).toEqual({});
    expect(businessProblems(edit(running, { address: 'a' }), start).address).toMatch(/3/);
    expect(businessProblems(edit(running, { address: '' }), start).address).toMatch(/Enter/);
    expect(businessProblems(edit(running, { yourName: 'A' }), start).yourName).toMatch(/2/);
    // An older value that would not pass today does not stop another change.
    const odd = { ...running, gstin: 'OLD', shopAddress: '' , companyAddress: '' };
    expect(businessProblems(edit(odd, { businessName: 'New name' }), businessStart(odd))).toEqual({});
  });

  it('fills the empty records of a new workspace', () => {
    expect(businessRequests(edit(fresh, typed), fresh)).toEqual({
      company: { companyName: 'Asha Traders', address: '12 Market Road' },
      shop: { address: '12 Market Road', taxId: '29ABCDE1234F1Z5' },
      profile: null,
    });
  });

  it('writes only what changed', () => {
    expect(businessRequests(edit(running), running)).toEqual({ company: null, shop: null, profile: null });
    expect(businessRequests(edit(running, { businessName: 'Asha and Sons', yourName: 'Asha R' }), running)).toEqual({
      company: { companyName: 'Asha and Sons' },
      shop: null,
      profile: { name: 'Asha R' },
    });
  });

  it('keeps a company address that differs from the shop’s, and clears a GSTIN that was taken away', () => {
    expect(businessRequests(edit(running, { address: '14 Market Road', gstin: '' }), running)).toEqual({
      company: null,
      shop: { address: '14 Market Road', taxId: '' },
      profile: null,
    });
    const same = { ...running, companyAddress: '12 Market Road' };
    expect(businessRequests(edit(same, { address: '14 Market Road' }), same).company).toEqual({ address: '14 Market Road' });
  });

  it('writes to the company alone when there is no shop', () => {
    const none = { ...running, shopAddress: null, gstin: '' };
    expect(businessRequests(edit(none, { address: '2 New Street' }), none)).toEqual({ company: { address: '2 New Street' }, shop: null, profile: null });
  });
});
