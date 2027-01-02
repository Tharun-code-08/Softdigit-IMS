import { describe, expect, it } from 'vitest';
import { asSent } from './as-sent';
import { customerBody, customerEntry, customerPatch, customerProblems, CUSTOMER_ALIKE, duplicateCustomerId, emptyCustomer, EMPTY_CUSTOMER } from './customer-form';
import { restoredValues } from './kit/form-values';

describe('customer form', () => {
  it('sends what is filled in, in the server’s format', () => {
    expect(customerBody({ ...EMPTY_CUSTOMER, customerName: ' Ravi Stores ', taxId: '29abcde1234f1z5', phone: '98400 12345' }, false)).toEqual({
      body: { customerName: 'Ravi Stores', taxId: '29ABCDE1234F1Z5', phone: '98400 12345' },
      problem: null,
    });
  });

  it('clears emptied fields on an edit', () => {
    expect(customerBody({ ...EMPTY_CUSTOMER, customerName: 'Ravi Stores' }, true).body).toMatchObject({ customerName: 'Ravi Stores', email: null, taxId: null });
  });

  it('names the first problem', () => {
    expect(customerBody(EMPTY_CUSTOMER, false).problem).toMatch(/name/);
    expect(customerBody({ ...EMPTY_CUSTOMER, customerName: 'Ravi', email: 'ravi@' }, false).problem).toMatch(/email/);
    expect(customerBody({ ...EMPTY_CUSTOMER, customerName: 'Ravi', taxId: '29ABC' }, false).problem).toMatch(/GSTIN/);
    expect(customerBody({ ...EMPTY_CUSTOMER, customerName: 'Ravi', pan: 'ABC' }, false).problem).toMatch(/PAN/);
  });

  it('finds the existing customer a duplicate refusal names', () => {
    expect(duplicateCustomerId({ response: { status: 409, data: { error: { code: 'DUPLICATE_RECORD', details: { recordId: 'c1' } } } } })).toBe('c1');
    expect(duplicateCustomerId({ response: { status: 409, data: { code: 'DUPLICATE_RECORD', details: { recordId: 'c2' } } } })).toBe('c2');
    expect(duplicateCustomerId({ response: { status: 400, data: {} } })).toBeNull();
  });

  it('marks all that is wrong at once, and asks only a new one for its shop', () => {
    const wrong = { ...emptyCustomer(''), customerName: 'R', email: 'ravi@', taxId: '29ABC', pan: 'ABC' };
    expect(Object.keys(customerProblems(wrong, { isNew: true })).sort()).toEqual(['customerName', 'email', 'pan', 'shopId', 'taxId']);
    expect(customerProblems({ ...emptyCustomer(''), customerName: 'Ravi Stores' }, { isNew: false })).toEqual({});
  });

  it('marks a mistyped GSTIN, but not the one that the customer has already', () => {
    const typed = { ...emptyCustomer('main'), customerName: 'Ravi Stores', taxId: '29ABCDE1234F1Z5' };
    expect(Object.keys(customerProblems(typed, { isNew: true }))).toEqual(['taxId']);
    expect(customerProblems({ ...typed, taxId: '29abcde1234f1zw' }, { isNew: true })).toEqual({});
    // Somebody changes only the phone number.
    expect(customerProblems({ ...typed, phone: '98765' }, { isNew: false, savedGstin: '29ABCDE1234F1Z5' })).toEqual({});
    expect(customerProblems({ ...typed, taxId: '201234567K' }, { isNew: false, savedGstin: '201234567K' })).toEqual({});
  });

  it('shows again what an older version of the app had sent', () => {
    const sent = { customerName: 'Ravi Stores', phone: '98400', shopId: 'town' };
    expect(restoredValues(emptyCustomer('main'), sent)).toEqual({ ...emptyCustomer('town'), customerName: 'Ravi Stores', phone: '98400' });
  });
});

describe('a change of a customer', () => {
  const ravi = customerEntry({ customerName: 'Ravi Stores', phone: null, email: 'r@ravi.in', isActive: true }, { route: 'north' });

  it('starts with every field of the form, also an empty one', () => {
    expect(Object.keys(ravi).sort()).toEqual(Object.keys(emptyCustomer('')).sort());
    expect(ravi).toMatchObject({ phone: '', email: 'r@ravi.in', own: { route: 'north' } });
  });

  it('sends only what was typed, and null for what was emptied', () => {
    expect(customerPatch({ phone: ' 98765 ', email: ' ', taxId: '29abcde1234f1z5', pan: 'abcde1234f', own: { route: 'south' } })).toEqual({ phone: '98765', email: null, taxId: '29ABCDE1234F1Z5', pan: 'ABCDE1234F' });
    expect(customerPatch({ isActive: false })).toEqual({ isActive: false });
  });

  it('is known again when the server has tidied it', () => {
    const sent = { ...ravi, customerName: 'Ravi & Sons ', email: 'Office@Ravi.in', pan: 'abcde1234f', own: { route: 'south', size: null } };
    const now = { ...ravi, customerName: 'Ravi & Sons', email: 'office@ravi.in', pan: 'ABCDE1234F', own: { route: 'south' } };
    expect(asSent(now, sent, CUSTOMER_ALIKE)).toEqual(sent);
  });
});
