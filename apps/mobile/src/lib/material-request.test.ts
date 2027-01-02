import { describe, expect, it } from 'vitest';
import { asSent } from '@/lib/as-sent';
import { hasChanges, onNewerRecord, withTyped } from '@/lib/kit/form-values';
import {
  addRequestLine, canCancelRequest, canChangeRequest, emptyRequest, isEmptyRequest, leftToOrder, PURPOSES, REQUEST_SAME, REQUEST_STANDS, requestBody, requestEntry, requestProblems, withLineBack, withoutProduct, withScanned, type RequestForm, type SavedRequest,
} from './material-request';

const product = { id: 'p1', productCode: 'SKU-1', description: 'Widget', uom: 'PCS' };
const other = { ...product, id: 'p2', productCode: 'SKU-2' };
const form = (more: Partial<RequestForm> = {}): RequestForm => ({ ...emptyRequest('s1'), lines: addRequestLine([], product), ...more });

describe('material request lines', () => {
  it('adds a product once and sends products with quantities', () => {
    const lines = addRequestLine(addRequestLine([], product), product);
    expect(lines).toHaveLength(1);
    expect(requestBody(form({ lines: [{ ...lines[0]!, quantity: '12.5' }] })).items).toEqual([{ productId: 'p1', quantity: 12.5 }]);
  });

  it('sends a note only when there is one, also out of a draft without notes', () => {
    const [line] = addRequestLine([], product);
    expect(requestBody(form({ lines: [{ ...line!, notes: ' for the new shelf ' }] })).items).toEqual([{ productId: 'p1', quantity: 1, notes: 'for the new shelf' }]);
    expect(requestBody(form({ lines: [{ ...line!, notes: undefined }] })).items).toEqual([{ productId: 'p1', quantity: 1 }]);
  });

  it('puts a line back where it was, and not beside itself', () => {
    const lines = addRequestLine(addRequestLine([], product), other);
    const without = withoutProduct(lines, 'p1');
    expect(without.map(({ productId }) => productId)).toEqual(['p2']);
    expect(withLineBack(without, lines[0]!, 0)).toEqual(lines);
    expect(withLineBack(lines, lines[0]!, 0)).toEqual(lines);
  });
});

describe('scanning what is needed', () => {
  it('adds to the line that is there, with all the pieces of a box', () => {
    const once = withScanned([], product, 1);
    expect(once).toEqual(addRequestLine([], product));
    const box = withScanned(withScanned(once, other, 1), product, 12);
    expect(box.map(({ productId, quantity }) => [productId, quantity])).toEqual([['p1', '13'], ['p2', '1']]);
    // What somebody has typed meanwhile stays, and a line that was emptied starts anew.
    expect(withScanned([{ ...once[0]!, quantity: '2.5', notes: 'soon' }], product, 0.25)[0]).toMatchObject({ quantity: '2.75', notes: 'soon' });
    expect(withScanned([{ ...once[0]!, quantity: '' }], product, 12)[0]?.quantity).toBe('12');
  });
});

describe('changing a material request', () => {
  const saved: SavedRequest = { shopId: 's1', purpose: 'TRANSFER', requiredBy: '2027-01-20T00:00:00.000Z', notes: null, items: [{ quantity: '12.500', notes: 'for the shelf', product }, { quantity: 3, product: other }] };
  const opened = requestEntry(saved);
  it('begins with what was saved', () => {
    expect(opened).toEqual({ shopId: 's1', purpose: 'TRANSFER', requiredBy: '2027-01-20', notes: '', lines: [{ productId: 'p1', label: 'SKU-1 — Widget', uom: 'PCS', quantity: '12.5', notes: 'for the shelf' }, { productId: 'p2', label: 'SKU-2 — Widget', uom: 'PCS', quantity: '3', notes: '' }] });
    expect(requestBody(opened)).toEqual({ shopId: 's1', purpose: 'TRANSFER', requiredBy: '2027-01-20', items: [{ productId: 'p1', quantity: 12.5, notes: 'for the shelf' }, { productId: 'p2', quantity: 3 }] });
  });

  it('is no change when the lines only come in another order, and is one at each letter', () => {
    const turned = { lines: [...opened.lines].reverse() };
    expect(hasChanges(withTyped(opened, {}, turned, REQUEST_SAME))).toBe(false);
    const typed = { lines: opened.lines.map((line) => ({ ...line, quantity: '12.' })) };
    expect(hasChanges(withTyped(opened, {}, typed, REQUEST_SAME))).toBe(true);
  });

  it('is found again after a lost answer, although it is written otherwise there', () => {
    const typed = { notes: ' soon ', lines: [{ ...opened.lines[1]!, quantity: '4.0' }, { ...opened.lines[0]!, notes: ' top ' }] };
    const now = requestEntry({ ...saved, notes: 'soon', items: [{ quantity: '12.5', notes: 'top', product }, { quantity: '4', product: other }] });
    expect(hasChanges(onNewerRecord(now, typed, REQUEST_STANDS))).toBe(false);
    expect(hasChanges(onNewerRecord(opened, typed, REQUEST_STANDS))).toBe(true);
    expect(asSent(now, { ...opened, ...typed }, REQUEST_STANDS)).toMatchObject(typed);
  });

  it('is possible until somebody decides about it, and after it was sent back', () => {
    expect(['DRAFT', 'REJECTED', 'PENDING_APPROVAL', 'APPROVED', 'ORDERED', 'CANCELLED'].map(canChangeRequest)).toEqual([true, true, false, false, false, false]);
  });
});

describe('the form of a material request', () => {
  it('marks all that is wrong at once', () => {
    expect(requestProblems(emptyRequest(''))).toEqual({ shopId: 'Choose the shop the goods are for', lines: 'Add at least one product' });
    const [line] = addRequestLine([], product);
    const wrong = requestProblems(form({ lines: ['1', '0', '', '1.2345', 'two'].map((quantity) => ({ ...line!, quantity })) }));
    expect(Object.keys(wrong)).toEqual(['lines.1.quantity', 'lines.2.quantity', 'lines.3.quantity', 'lines.4.quantity']);
    expect(requestProblems(form())).toEqual({});
  });

  it('takes a fourth decimal in a guest house', () => {
    const fine = form({ lines: [{ ...addRequestLine([], product)[0]!, quantity: '0.0125' }] });
    expect([requestProblems(fine, 4), requestProblems(fine)]).toEqual([{}, { 'lines.0.quantity': 'Enter a quantity above zero, with at most 3 decimals' }]);
  });

  it('sends the day and the notes only when there are some', () => {
    expect(requestBody(form())).toEqual({ shopId: 's1', purpose: 'PURCHASE', items: [{ productId: 'p1', quantity: 1 }] });
    expect(requestBody(form({ purpose: 'TRANSFER', requiredBy: '2027-01-20', notes: ' soon ' }))).toMatchObject({ purpose: 'TRANSFER', requiredBy: '2027-01-20', notes: 'soon' });
  });

  it('is not worth keeping for its shop alone', () => {
    expect([isEmptyRequest(emptyRequest('s1')), isEmptyRequest(form()), isEmptyRequest({ ...emptyRequest('s1'), notes: 'soon' })]).toEqual([true, false, false]);
  });
});

it('words the purpose as the web does', () => {
  expect(PURPOSES.map((p) => p.label)).toEqual(['Buy', 'Move from another shop']);
});

it('offers cancel and ordering only where the server allows them', () => {
  expect(['DRAFT', 'REJECTED', 'APPROVED'].every(canCancelRequest)).toBe(true);
  expect(['PENDING_APPROVAL', 'ORDERED', 'CANCELLED'].some(canCancelRequest)).toBe(false);
  expect(leftToOrder([{ quantity: '5', orderedQuantity: '5' }, { quantity: 2 }])).toBe(true);
  expect(leftToOrder([{ quantity: '5', orderedQuantity: '5' }])).toBe(false);
  expect(leftToOrder(undefined)).toBe(false);
});
