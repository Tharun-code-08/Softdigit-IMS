import { BadRequestException } from '@nestjs/common';
import { billingContactEmail, normalizeBillingDetails } from './billing-details';

describe('the billing contact in billing details', () => {
  it('is kept in lower case, trimmed, and alone is enough to make billing details', () => {
    expect(normalizeBillingDetails({ email: '  Accounts@Example.COM ' })).toEqual({ legalName: null, gstin: null, stateCode: null, address: null, email: 'accounts@example.com' });
  });

  it('is optional, and an empty one clears it', () => {
    expect(normalizeBillingDetails({ legalName: 'Asha Traders' })).toMatchObject({ legalName: 'Asha Traders', email: null });
    expect(normalizeBillingDetails({ email: '   ' })).toBeNull();
  });

  it('refuses something that is not one address', () => {
    for (const email of ['accounts', 'a@b', 'two@example.com, other@example.com', 'a b@example.com', '<a@example.com>']) {
      expect(() => normalizeBillingDetails({ email })).toThrow(BadRequestException);
    }
  });

  it('is read back only when it is a usable address', () => {
    expect(billingContactEmail({ email: ' Accounts@Example.com ' })).toBe('accounts@example.com');
    for (const stored of [null, undefined, 'text', 7, {}, { email: null }, { email: 'nope' }, { email: 5 }]) expect(billingContactEmail(stored)).toBeNull();
  });
});
