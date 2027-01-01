import { describe, expect, it } from 'vitest';
import { addRequestLine, canCancelRequest, emptyRequest, isEmptyRequest, leftToOrder, PURPOSES, requestBody, requestProblems, withLineBack, withoutProduct, type RequestForm } from './material-request';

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

describe('the form of a material request', () => {
  it('marks all that is wrong at once', () => {
    expect(requestProblems(emptyRequest(''))).toEqual({ shopId: 'Choose the shop the goods are for', lines: 'Add at least one product' });
    const [line] = addRequestLine([], product);
    const wrong = requestProblems(form({ lines: ['1', '0', '', '1.2345', 'two'].map((quantity) => ({ ...line!, quantity })) }));
    expect(Object.keys(wrong)).toEqual(['lines.1.quantity', 'lines.2.quantity', 'lines.3.quantity', 'lines.4.quantity']);
    expect(requestProblems(form())).toEqual({});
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
