import { describe, expect, it } from 'vitest';
import { offeredCustomers, otherShopOf, pickedCustomer, toCustomerChoice } from './customer-choice';

const row = { id: 'c1', customerCode: 'C-1', customerName: 'Kumar', shopId: 's1', shop: { shopName: 'Main' }, isActive: true };

describe('choosing a customer', () => {
  it('carries the shop of a list row', () => {
    expect(pickedCustomer(toCustomerChoice(row))).toEqual({ id: 'c1', customerName: 'Kumar', customerCode: 'C-1', shopId: 's1', shopName: 'Main' });
    expect(toCustomerChoice({ ...row, shopId: undefined, shop: null }).shop).toBeNull();
  });

  it('names the shop of the customer when the document is made in another one', () => {
    const kumar = pickedCustomer(toCustomerChoice(row));
    expect([otherShopOf(kumar, 's2'), otherShopOf(kumar, 's1'), otherShopOf(kumar, ''), otherShopOf({ id: 'x', customerName: 'X' }, 's1')]).toEqual(['Main', null, null, null]);
  });

  it('leaves out switched-off customers', () => {
    const off = toCustomerChoice({ ...row, id: 'c2', isActive: false });
    expect(offeredCustomers([off, toCustomerChoice(row)]).map((c) => c.id)).toEqual(['c1']);
  });
});
