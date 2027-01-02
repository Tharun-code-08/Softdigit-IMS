import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ORDER_FILTERS, orderChips, orderFilter, ordersToReceivePage } from './purchase-order-list';

describe('the purchase orders with something still to come', () => {
  it('are a chip of their own, only with a server that can list them', () => {
    expect(orderChips(true).map(({ label }) => label)).toEqual(['All', 'To receive', 'Draft', 'Confirmed', 'Partially received', 'Fully received', 'Cancelled']);
    expect(orderChips(false).map(({ value }) => value)).toEqual(['', 'DRAFT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'CANCELLED']);
  });

  it('are the confirmed ones on an older server, which refuses a word that it does not know', () => {
    expect([orderFilter('TO_RECEIVE', true), orderFilter('TO_RECEIVE', false), orderFilter('DRAFT', false), orderFilter(undefined, false)]).toEqual(['TO_RECEIVE', 'CONFIRMED', 'DRAFT', undefined]);
  });

  it('are what Home opens, in the shop that its number is of', () => {
    expect([ordersToReceivePage('s1'), ordersToReceivePage('')]).toEqual(['/purchase-orders?status=TO_RECEIVE&shop=s1', '/purchase-orders?status=TO_RECEIVE']);
  });

  it('are asked for in the words of the server', () => {
    const dto = readFileSync(path.resolve(__dirname, '../../../api/src/modules/purchase-orders/dto/list-purchase-orders.dto.ts'), 'utf8');
    expect(ORDER_FILTERS.filter((filter) => !dto.includes(`'${filter}'`))).toEqual([]);
  });
});
