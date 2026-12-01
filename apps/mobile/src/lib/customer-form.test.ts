import { describe, expect, it } from 'vitest';
import { customerBody, duplicateCustomerId, EMPTY_CUSTOMER } from './customer-form';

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
});
