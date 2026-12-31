import { describe, expect, it } from 'vitest';
import { offeredCustomers, pickedCustomer, toCustomerChoice } from './customer-choice';

const row = { id: 'c1', customerCode: 'C-1', customerName: 'Kumar', shopId: 's1', shop: { shopName: 'Main' }, isActive: true };

describe('choosing a customer', () => {
  it('carries the shop of a list row', () => {
    expect(pickedCustomer(toCustomerChoice(row))).toEqual({ id: 'c1', customerName: 'Kumar', customerCode: 'C-1', shopId: 's1', shopName: 'Main' });
    expect(toCustomerChoice({ ...row, shopId: undefined, shop: null }).shop).toBeNull();
  });

  it('leaves out switched-off customers', () => {
    const off = toCustomerChoice({ ...row, id: 'c2', isActive: false });
    expect(offeredCustomers([off, toCustomerChoice(row)]).map((c) => c.id)).toEqual(['c1']);
  });
});
