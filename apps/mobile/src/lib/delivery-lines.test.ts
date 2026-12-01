import { describe, expect, it } from 'vitest';
import { deliveryItems, leftToShip } from './delivery-lines';

const lines = [
  { id: 'a', label: 'SKU-1', ordered: 6, shipped: 2 },
  { id: 'b', label: 'SKU-2', ordered: 3, shipped: 3 },
];

describe('delivery quantities', () => {
  it('starts with what is left on each line', () => {
    expect(leftToShip(lines[0])).toBe(4);
    expect(deliveryItems(lines, {})).toEqual({ items: [{ salesOrderItemId: 'a', quantity: 4 }], problem: null });
  });

  it('takes a part delivery and refuses more than is left', () => {
    expect(deliveryItems(lines, { a: '1.5' }).items).toEqual([{ salesOrderItemId: 'a', quantity: 1.5 }]);
    expect(deliveryItems(lines, { a: '5' }).problem).toBe('SKU-1: only 4 left to deliver.');
    expect(deliveryItems(lines, { a: 'x' }).problem).toMatch(/as a number/);
    expect(deliveryItems(lines, { a: '0' }).problem).toMatch(/Nothing to deliver/);
  });
});

describe('serial-numbered lines on a delivery', () => {
  it('sends one serial per unit delivered', () => {
    const phones = [{ id: 'p', label: 'Phone', ordered: 2, shipped: 0, serialised: true }];
    expect(deliveryItems(phones, {}, { p: ['A'] }).problem).toBe('Phone: scan 2 serials (1 so far).');
    expect(deliveryItems(phones, { p: '1' }, { p: ['A'] }).items).toEqual([{ salesOrderItemId: 'p', quantity: 1, serialNumbers: ['A'] }]);
  });
});
