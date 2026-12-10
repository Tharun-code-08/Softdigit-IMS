import { describe, expect, it } from 'vitest';
import { EMPTY_BILLING_DETAILS, billingDetailsPayload, cleanGstin, validateBillingDetails } from './billing-details';

const form = (overrides: Partial<typeof EMPTY_BILLING_DETAILS>) => ({ ...EMPTY_BILLING_DETAILS, ...overrides });
const GSTIN = '29ABCDE1234F1Z5';

describe('billing details', () => {
  it('uppercases a GSTIN and drops spaces', () => {
    expect(cleanGstin(' 29abcde 1234f1z5 ')).toBe(GSTIN);
  });

  it('accepts everything empty: a buyer without a GSTIN still gets an invoice', () => {
    expect(validateBillingDetails(EMPTY_BILLING_DETAILS)).toEqual({});
    expect(billingDetailsPayload(EMPTY_BILLING_DETAILS, false)).toBeUndefined();
  });

  it('checks the GSTIN length and shape only loosely, leaving the check character to the server', () => {
    expect(validateBillingDetails(form({ gstin: '29ABCDE1234' })).gstin).toMatch(/15 characters/);
    expect(validateBillingDetails(form({ gstin: 'ABCDE1234F1Z529' })).gstin).toMatch(/does not look like a GSTIN/);
    expect(validateBillingDetails(form({ gstin: GSTIN.toLowerCase() }))).toEqual({});
    expect(validateBillingDetails(form({ gstin: GSTIN, stateCode: '27' })).stateCode).toMatch(/does not match/);
    expect(validateBillingDetails(form({ gstin: GSTIN, stateCode: '29' }))).toEqual({});
  });

  it('checks the email address shape', () => {
    expect(validateBillingDetails(form({ email: 'accounts' })).email).toMatch(/valid email/);
    expect(validateBillingDetails(form({ email: 'accounts@shop.in' }))).toEqual({});
  });

  it('builds the payload from what was filled in, taking the state from the GSTIN', () => {
    expect(billingDetailsPayload(form({ legalName: ' Acme Traders ', gstin: GSTIN.toLowerCase(), address: ' 1 MG Road ' }), false)).toEqual({
      legalName: 'Acme Traders', gstin: GSTIN, stateCode: '29', address: '1 MG Road',
    });
    expect(billingDetailsPayload(form({ stateCode: '27', address: 'Pune' }), false)).toEqual({ stateCode: '27', address: 'Pune' });
  });

  it('leaves the email out unless it was loaded or typed in, since an empty one clears the saved contact', () => {
    expect(billingDetailsPayload(form({ legalName: 'Acme' }), false)).toEqual({ legalName: 'Acme' });
    expect(billingDetailsPayload(form({ legalName: 'Acme', email: 'a@b.in' }), true)).toEqual({ legalName: 'Acme', email: 'a@b.in' });
    expect(billingDetailsPayload(form({ legalName: 'Acme', email: '' }), true)).toEqual({ legalName: 'Acme', email: '' });
    expect(billingDetailsPayload(form({ email: '' }), true)).toBeUndefined();
  });
});
