import { describe, expect, it } from 'vitest';
import { atTheirPlaces, lineMarks, marksAfter, marksOf, ownName, type MarkRules } from './marks';

const RULES: MarkRules = { names: { items: 'lines', customerId: 'customer' }, fields: ['customer', 'orderDate', 'lines'], lines: { lines: ['quantity', 'unitPrice'] } };

describe('the fields of a refusal', () => {
  it('get the names of the form, also in a line', () => {
    expect([ownName('customerId', RULES.names), ownName('items.2.quantity', RULES.names), ownName('itemsNote', RULES.names), ownName('orderDate')]).toEqual(['customer', 'lines.2.quantity', 'itemsNote', 'orderDate']);
    // The longer name is the closer one.
    expect(ownName('plants.0.openingStock', { plants: 'shops', 'plants.0': 'here' })).toBe('here.openingStock');
  });

  it('are marked where the form can, and the rest is left for the words over the button', () => {
    const refused = { customerId: 'Choose a customer', 'items.1.quantity': 'Too many', 'items.1.hsnCode': 'Missing', shopId: 'Not yours' };
    expect(marksOf(refused, RULES)).toEqual({
      marks: { customer: 'Choose a customer', 'lines.1.quantity': 'Too many' },
      marked: ['customerId', 'items.1.quantity'],
    });
  });

  it('are marked in a group of fields of its own, such as those of the company', () => {
    const refused = { 'customFields.grade': 'Grade is required', customFields: 'Must be an object' };
    expect(marksOf(refused, { names: { customFields: 'own' }, fields: ['customer'], groups: ['own'] })).toEqual({ marks: { 'own.grade': 'Grade is required' }, marked: ['customFields.grade'] });
  });

  it('go to the line that was sent, where not all of them are', () => {
    const sentAt = [1, 3];
    expect(atTheirPlaces({ 'items.1.quantity': 'Too many', 'items.0.uom': 'Unknown', items: 'None', remarks: 'Too long' }, (index) => sentAt[index])).toEqual({ 'items.3.quantity': 'Too many', 'items.1.uom': 'Unknown', items: 'None', remarks: 'Too long' });
  });

  it('are found line by line', () => {
    const marks = { 'lines.1.quantity': 'Too many', 'lines.10.quantity': 'None' };
    expect([lineMarks(marks, 'lines', 1), lineMarks(marks, 'lines', 0)]).toEqual([{ quantity: 'Too many' }, {}]);
  });
});

describe('what is typed takes a mark away', () => {
  const marks = { customer: 'Choose', 'lines.0.quantity': 'A', 'lines.1.quantity': 'B' };

  it('that of its field, and no other', () => {
    expect(marksAfter(marks, 'customer', null, { id: 'c1' })).toEqual({ 'lines.0.quantity': 'A', 'lines.1.quantity': 'B' });
  });

  it('in a list that of the line that was changed', () => {
    expect(marksAfter(marks, 'lines', [{ quantity: '1' }, { quantity: '2' }], [{ quantity: '1' }, { quantity: '3' }])).toEqual({ customer: 'Choose', 'lines.0.quantity': 'A' });
  });

  it('in a group that of the field that was changed', () => {
    const own = { 'own.grade': 'A', 'own.weight': 'B' };
    expect(marksAfter(own, 'own', {}, { grade: 'x' })).toEqual({ 'own.weight': 'B' });
    expect(marksAfter(own, 'own', { grade: 'x' }, { grade: 'x', weight: '5' })).toEqual({ 'own.grade': 'A' });
  });

  it('in a list with another number of lines all of them, as they would stand at other lines', () => {
    expect(marksAfter(marks, 'lines', [{ quantity: '1' }, { quantity: '2' }], [{ quantity: '2' }])).toEqual({ customer: 'Choose' });
  });
});
