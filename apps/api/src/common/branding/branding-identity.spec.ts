import { resolveBrandingIdentity } from './branding-identity';

describe('resolveBrandingIdentity', () => {
  const company = { companyName: 'Record Co', address: 'Record street' };

  it('uses the name, address and GSTIN saved under branding', () => {
    expect(
      resolveBrandingIdentity({
        company,
        companyProfile: { companyName: 'Brand Co', address: 'Brand street', gstNumber: '33ABCDE1234F1Z5' },
      }),
    ).toEqual({ companyName: 'Brand Co', address: 'Brand street', gstin: '33ABCDE1234F1Z5' });
  });

  it('falls back to the company record when branding is blank', () => {
    expect(resolveBrandingIdentity({ company, companyProfile: { companyName: '  ', address: '', gstNumber: null } })).toEqual({
      companyName: 'Record Co',
      address: 'Record street',
      gstin: null,
    });
  });

  it("lets a shop's own branding or GSTIN win over the company's", () => {
    const companyProfile = { gstNumber: '33ABCDE1234F1Z5', address: 'Brand street' };
    expect(resolveBrandingIdentity({ company, companyProfile, shop: { taxId: '29ABCDE1234F1Z5' } }).gstin).toBe('29ABCDE1234F1Z5');
    expect(
      resolveBrandingIdentity({ company, companyProfile, shop: { taxId: '29ABCDE1234F1Z5' }, shopProfile: { gstNumber: '27ABCDE1234F1Z5', address: 'Shop brand street' } }),
    ).toMatchObject({ gstin: '27ABCDE1234F1Z5', address: 'Shop brand street' });
    expect(resolveBrandingIdentity({ company, companyProfile, shop: { taxId: null } }).gstin).toBe('33ABCDE1234F1Z5');
  });
});
