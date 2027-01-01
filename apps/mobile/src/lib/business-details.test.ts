import { describe, expect, it } from 'vitest';
import { BUSINESS_ALIKE, businessProblems, businessRequests, businessShop, businessStart, isShopFirst, normalizeGstin, withoutGivenName, type BusinessForm, type BusinessRecords } from './business-details';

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

  it('are those of the shop the person works in, else of the first open one', () => {
    const shops = [{ id: 'closed', isActive: false }, { id: 's1', isActive: true }, { id: 's2', isActive: true }];
    expect(businessShop(shops, 's2')).toEqual({ shop: shops[2], isOneOfSeveral: true });
    expect(businessShop(shops, '').shop).toBe(shops[1]);
    expect(businessShop(shops, 'closed').shop).toBe(shops[1]);
    expect(businessShop(shops.slice(0, 2), 's1').isOneOfSeveral).toBe(false);
    expect(businessShop([], 's1')).toEqual({ shop: null, isOneOfSeveral: false });
  });

  it('leave out the name that a new workspace was given', () => {
    expect([withoutGivenName('Asha’s Workspace'), withoutGivenName("Asha's Workspace"), withoutGivenName('Asha Traders')]).toEqual(['', '', 'Asha Traders']);
  });

  it('stand as asked when the server has only taken out spaces', () => {
    expect(BUSINESS_ALIKE.gstin('29abcde 1234f1z5', '29ABCDE1234F1Z5')).toBe(true);
    expect(BUSINESS_ALIKE.address(' 12  Market Road ', '12 Market Road')).toBe(true);
    expect(BUSINESS_ALIKE.businessName('Asha Traders', 'Asha Trader')).toBe(false);
  });

  it('fills the empty records of a new workspace', () => {
    expect(businessRequests(edit(fresh, typed), fresh, true)).toEqual({
      company: { companyName: 'Asha Traders', address: '12 Market Road' },
      shop: { address: '12 Market Road', taxId: '29ABCDE1234F1Z5' },
      profile: null,
    });
  });

  it('writes only what changed', () => {
    expect(businessRequests(edit(running), running, false)).toEqual({ company: null, shop: null, profile: null });
    expect(businessRequests(edit(running, { businessName: 'Asha and Sons', yourName: 'Asha R' }), running, false)).toEqual({
      company: { companyName: 'Asha and Sons' },
      shop: null,
      profile: { name: 'Asha R' },
    });
  });

  it('never makes the address of a shop that of the company by itself, when only a name was typed', () => {
    const branch = { ...running, companyAddress: '' };
    expect(businessStart(branch).address).toBe('12 Market Road');
    expect(businessRequests(edit(branch, { yourName: 'Asha R' }), branch, false)).toEqual({ company: null, shop: null, profile: { name: 'Asha R' } });
    expect(businessRequests(edit(branch, { businessName: 'Asha and Sons' }), branch, false).company).toEqual({ companyName: 'Asha and Sons' });
    // A company without one takes the address that somebody types.
    expect(businessRequests(edit(branch, { address: '14 Market Road' }), branch, true)).toEqual({ company: { address: '14 Market Road' }, shop: { address: '14 Market Road' }, profile: null });
  });

  it('keeps a company address that differs from the shop’s, and clears a GSTIN that was taken away', () => {
    expect(businessRequests(edit(running, { address: '14 Market Road', gstin: '' }), running, true)).toEqual({
      company: null,
      shop: { address: '14 Market Road', taxId: '' },
      profile: null,
    });
    const same = { ...running, companyAddress: '12 Market Road' };
    expect(businessRequests(edit(same, { address: '14 Market Road' }), same, true).company).toEqual({ address: '14 Market Road' });
  });

  it('still differ from the form when a save breaks off after its first part, so that the rest is sent again', () => {
    // One address on both records, and it is changed.
    const same = { ...running, companyAddress: '12 Market Road' };
    const form = edit(same, { address: '14 Market Road' });
    expect(isShopFirst(same)).toBe(false);
    const half = { ...same, companyAddress: '14 Market Road' };
    expect(businessStart(half).address).toBe('12 Market Road');
    expect(businessRequests(form, half, true)).toEqual({ company: null, shop: { address: '14 Market Road' }, profile: null });
  });

  it('have the address of the shop first while it has none', () => {
    expect([isShopFirst(fresh), isShopFirst({ ...running, shopAddress: '' }), isShopFirst(running)]).toEqual([true, true, false]);
    // That of the company goes along with the next save, as it was typed.
    const half = { ...fresh, shopAddress: '12 Market Road' };
    expect(businessRequests(edit(half, { businessName: 'Asha Traders' }), half, true).company).toEqual({ companyName: 'Asha Traders', address: '12 Market Road' });
  });

  it('writes to the company alone when there is no shop', () => {
    const none = { ...running, shopAddress: null, gstin: '' };
    expect(businessRequests(edit(none, { address: '2 New Street' }), none, true)).toEqual({ company: { address: '2 New Street' }, shop: null, profile: null });
  });
});
