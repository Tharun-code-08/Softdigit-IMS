import { describe, expect, it } from 'vitest';
import { asksForMore, quickBody, quickProblems, startOf } from './quick-party';

const party = { name: 'Ravi Stores', phone: '98765 43210', taxId: '29abcde1234f1zw', state: 'Karnataka', shopId: 'main' };

describe('adding somebody from inside a form', () => {
  it('starts with what was searched for', () => {
    expect(startOf(' Ravi ', 'main')).toEqual({ name: 'Ravi', phone: '', taxId: '', state: '', shopId: 'main' });
    expect(startOf('+91 98765-43210', '')).toMatchObject({ name: '', phone: '+91 98765-43210' });
    expect(startOf('7 Hills', '')).toMatchObject({ name: '7 Hills', phone: '' });
  });

  it('asks for a name, and for the shop of a customer', () => {
    expect(quickProblems({ ...party, name: 'R', shopId: '' }, true)).toEqual({ name: 'Enter the name', shopId: 'Choose the shop' });
    expect(quickProblems({ ...party, shopId: '' }, false)).toEqual({});
    expect(quickProblems({ ...party, taxId: '29ABC' }, true)).toEqual({ taxId: expect.stringMatching(/15 characters/) });
  });

  it('sends what the full form sends', () => {
    expect(quickBody('customer', party)).toEqual({ customerName: 'Ravi Stores', phone: '98765 43210', taxId: '29ABCDE1234F1ZW', state: 'Karnataka', shopId: 'main' });
    expect(quickBody('supplier', { ...party, phone: '', state: '' })).toEqual({ supplierName: 'Ravi Stores', taxId: '29ABCDE1234F1ZW' });
  });

  it('leads to the full form when the company asks for more', () => {
    expect([asksForMore('MANDATORY_FIELDS_MISSING'), asksForMore('CUSTOM_FIELDS_INVALID'), asksForMore('DUPLICATE_RECORD'), asksForMore(undefined)]).toEqual([true, true, false, false]);
  });
});
