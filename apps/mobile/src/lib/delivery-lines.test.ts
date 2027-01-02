import { describe, expect, it } from 'vitest';
import { heldForm } from '@/lib/kit/kept-form';
import { restoredValues } from '@/lib/kit/form-values';
import { deliveryIsOver, deliveryItems, deliveryProblems, deliveryRequest, emptyDelivery, isEmptyDelivery, keptDeliveryForm, leftToShip, quantityOf, type DeliveryForm, type KeptDelivery } from './delivery-lines';

const lines = [
  { id: 'a', label: 'SKU-1', ordered: 6, shipped: 2 },
  { id: 'b', label: 'SKU-2', ordered: 3, shipped: 3 },
  { id: 'c', label: 'SKU-3', ordered: 1, shipped: 0 },
];
const form = (typed: Record<string, string> = {}, serials: Record<string, string[]> = {}): DeliveryForm => ({ typed, serials });

describe('what to deliver', () => {
  it('starts with what is left on each line, and nothing typed is worth keeping', () => {
    expect([leftToShip(lines[0]), leftToShip(lines[1]), leftToShip({ ordered: 1.1, shipped: 0.3 }), quantityOf(lines[0], form())]).toEqual([4, 0, 0.8, '4']);
    expect(deliveryProblems(lines, emptyDelivery())).toEqual({});
    expect(deliveryItems(lines, emptyDelivery())).toEqual([{ salesOrderItemId: 'a', quantity: 4 }, { salesOrderItemId: 'c', quantity: 1 }]);
    expect([isEmptyDelivery(emptyDelivery()), isEmptyDelivery(form({}, { a: [] })), isEmptyDelivery(form({ a: '' })), isEmptyDelivery(form({}, { a: ['S1'] }))]).toEqual([true, true, false, false]);
  });

  it('can be a part of it, and a line that is emptied stays behind', () => {
    expect(deliveryItems(lines, form({ a: '1.5', c: '' }))).toEqual([{ salesOrderItemId: 'a', quantity: 1.5 }]);
    expect(deliveryItems(lines, form({ a: '0' }))).toEqual([{ salesOrderItemId: 'c', quantity: 1 }]);
  });

  it('marks the line that is wrong, all of them at once', () => {
    expect(deliveryProblems(lines, form({ a: '5', c: 'x' }))).toEqual({ 'typed.a': 'Only 4 left to deliver', 'typed.c': 'Enter the quantity as a number' });
    // "1,500" would be read as one and a half.
    expect(deliveryProblems(lines, form({ a: '1,500' }))).toEqual({ 'typed.a': 'Enter the quantity as a number' });
    expect(deliveryProblems(lines, form({ a: '1.2345' }))).toEqual({ 'typed.a': 'Use at most 3 decimals' });
    expect(deliveryProblems(lines, form({ a: '0', c: '' }))).toEqual({ 'typed.a': 'Enter a quantity for at least one item' });
  });

  it('can be all that is left, however many decimals that has', () => {
    const fine = [{ id: 'd', label: 'Saffron', ordered: 1.0005, shipped: 0 }];
    expect(deliveryProblems(fine, emptyDelivery())).toEqual({});
    expect(deliveryItems(fine, emptyDelivery())).toEqual([{ salesOrderItemId: 'd', quantity: 1.0005 }]);
  });
});

it('brings back a save that an older version of the app kept, and sends it again as it was', () => {
  const items = [{ salesOrderItemId: 'a', quantity: 1.5 }];
  const { request, shown } = heldForm<KeptDelivery>({ salesOrderId: 'o1', items, shown: { typed: { a: '1.5' }, serials: {} } });
  expect(shown).toBeNull();
  expect(restoredValues(emptyDelivery(), keptDeliveryForm(request))).toEqual(form({ a: '1.5' }));
  expect(deliveryRequest(request)).toEqual({ salesOrderId: 'o1', items });
  expect(keptDeliveryForm({ salesOrderId: 'o1', items })).toEqual({});
});

it('is over once the order is, or once everything of it has left', () => {
  const order = { soNumber: 'SO-1', status: 'CONFIRMED', items: [{ quantity: 2, shippedQty: 2 }, { quantity: 1 }] };
  expect(deliveryIsOver(order)).toBeNull();
  expect(deliveryIsOver({ ...order, status: 'CANCELLED' })).toBe('SO-1 is cancelled by now. Only a confirmed order is delivered.');
  expect(deliveryIsOver({ ...order, items: [{ quantity: 2, shippedQty: 2 }] })).toBe('Everything on SO-1 has been delivered.');
});

describe('serial-numbered lines', () => {
  const phones = [{ id: 'p', label: 'Phone', ordered: 2, shipped: 0, serialised: true }];

  it('have one serial for each unit that goes', () => {
    expect(deliveryProblems(phones, form({}, { p: ['A'] }))).toEqual({ 'serials.p': 'Phone: scan 2 serials (1 so far).' });
    expect(deliveryItems(phones, form({ p: '1' }, { p: ['A'] }))).toEqual([{ salesOrderItemId: 'p', quantity: 1, serialNumbers: ['A'] }]);
  });

  it('ask for none when nothing of the line goes', () => {
    expect(deliveryProblems([...phones, lines[0]], form({ p: '0' }))).toEqual({});
  });
});
