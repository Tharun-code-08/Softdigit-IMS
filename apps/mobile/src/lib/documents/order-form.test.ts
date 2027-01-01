import { describe, expect, it } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { emptyOrder, isEmptyOrder, orderCore, orderExtras, orderProblems, withCustomer, type OrderForm } from './order-form';
import { addProductLine } from './sale-lines';

const TODAY = '2027-01-01';
const rice = { id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG', sellingPrice: 50 };
const ravi = { id: 'c1', customerName: 'Ravi Stores', customerCode: 'C-1', shopId: 'town', shopName: 'Town shop' };
const filled = (more: Partial<OrderForm> = {}): OrderForm => ({ ...emptyOrder('main', TODAY), ...withCustomer(ravi), lines: addProductLine([], rice), ...more });

describe('a new sales order', () => {
  it('is made in the shop of its customer', () => {
    expect(filled().shopId).toBe('town');
    expect({ ...emptyOrder('main', TODAY), ...withCustomer({ id: 'c2', customerName: 'Walk in' }) }.shopId).toBe('main');
  });

  it('sends each line with its price, and nothing while something is missing', () => {
    expect(orderCore(filled({ remarks: 'Call first', expectedDate: '2027-01-09' }))).toEqual({ shopId: 'town', customerId: 'c1', orderDate: TODAY, items: [{ productId: 'p1', quantity: 1, unitPrice: 50, uom: 'KG' }] });
    for (const more of [{ customer: null }, { shopId: '' }, { lines: [] }, { orderDate: '' }]) expect(orderCore(filled(more))).toBeNull();
  });

  it('is saved with its delivery date and its remarks, where there are any', () => {
    expect([orderExtras(filled({ remarks: ' Call first ', expectedDate: '2027-01-09' })), orderExtras(filled({ remarks: ' ' }))]).toEqual([{ remarks: 'Call first', expectedDate: '2027-01-09' }, {}]);
  });

  it('marks everything that is missing at once', () => {
    expect(orderProblems(emptyOrder('', TODAY), true)).toEqual({ shopId: 'Choose the shop', customer: 'Choose the customer', lines: 'Add at least one product' });
    const [line] = filled().lines;
    expect(orderProblems(filled({ lines: [{ ...line, quantity: '0' }] }), true)).toEqual({ 'lines.0.quantity': 'Enter a quantity greater than 0' });
  });

  it('asks for no price while the usual one is still on its way', () => {
    const lines = addProductLine([], { ...rice, sellingPrice: null });
    expect([orderProblems(filled({ lines }), false), orderProblems(filled({ lines }), true)]).toEqual([{}, { 'lines.0.unitPrice': 'Enter the price' }]);
  });

  it('is worth keeping once something is in it', () => {
    const empty = emptyOrder('main', TODAY);
    expect([empty, filled({ lines: [] }), filled({ customer: null }), { ...empty, remarks: 'x' }, { ...empty, expectedDate: TODAY }, { ...empty, own: { grade: 'A' } }].map(isEmptyOrder)).toEqual([true, false, false, false, false, false]);
  });

  it('comes back from the draft of an older version of the app', () => {
    const { lines, customer } = filled();
    const older = { key: 'm-so-1', unconfirmed: false, shopId: 'town', customer, orderDate: '2026-12-31', lines };
    expect(restoredValues(emptyOrder('main', TODAY), older)).toEqual({ shopId: 'town', customer, orderDate: '2026-12-31', expectedDate: '', remarks: '', lines, own: {} });
  });
});
