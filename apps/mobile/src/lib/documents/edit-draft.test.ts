import { describe, expect, it } from 'vitest';
import { changedLineProblems, lineOf, orderEdit, orderIsOver, orderPatch, previewOfChange, quoteEdit, quoteIsOver, quotePatch, sameOrderLines, sameQuoteLines, savedParts, withSentPrices, type SavedLine } from './edit-draft';
import { addProductLine, lineProblems, orderItems, type SaleLineDraft } from './sale-lines';
import { withRates } from './line-prices';

const GST_18 = { cgstRate: 9, sgstRate: 9, igstRate: 0, cessRate: 0, cessPerUnit: 0 };
const rice = { productCode: 'RICE', description: 'Rice' };
const line = (more: Partial<SavedLine> = {}): SavedLine => ({ id: 'l1', productId: 'p1', quantity: 3, uom: 'KG', unitPrice: 50, discountAmount: 0, entry: null, isFree: false, taxes: GST_18, product: rice, ...more });
const boxed = line({ id: 'l2', productId: 'p2', quantity: 24, uom: 'PCS', unitPrice: 50, entry: { uom: 'BOX', quantity: 2, rate: 600 } });
const free = line({ id: 'l3', unitPrice: 0, quantity: 1, isFree: true });
const order = { orderDate: '2027-01-02T00:00:00.000Z', expectedDate: '2027-01-09T00:00:00.000Z', remarks: 'Payment terms: Net 30\nDelivery: 4 Mill Road', items: [line({ discountAmount: 5 }), boxed, free], customFields: { grade: 'B' } };
/** The same lines once they are saved again: with other ids. */
const again = (lines: readonly SaleLineDraft[]) => lines.map((one, index) => ({ ...one, key: `new-${index}` }));
const more = (lines: readonly SaleLineDraft[], quantity: string) => lines.map((one, index) => (index === 0 ? { ...one, quantity } : one));

describe('a saved order as a form', () => {
  const form = orderEdit(order);

  it('has its days, its remarks as they are, and its own fields', () => {
    expect(form).toMatchObject({ orderDate: '2027-01-02', expectedDate: '2027-01-09', remarks: order.remarks, own: { grade: 'B' } });
    expect(orderEdit({ ...order, expectedDate: null, remarks: null, customFields: null })).toMatchObject({ expectedDate: '', remarks: '', own: {} });
  });

  it('shows a line as it was entered', () => {
    expect(form.lines.map(({ key, quantity, uom, unitPrice, discount }) => [key, quantity, uom, unitPrice, discount])).toEqual([['l1', '3', 'KG', '50', '5'], ['l2', '2', 'BOX', '600', ''], ['l3', '1', 'KG', '0', '']]);
  });

  it('sends a line back with all that the form does not show', () => {
    expect(orderPatch({ lines: form.lines }).items).toEqual([
      { productId: 'p1', quantity: 3, unitPrice: 50, uom: 'KG', discountAmount: 5, ...GST_18 },
      { productId: 'p2', quantity: 2, unitPrice: 600, uom: 'BOX', ...GST_18 },
      { productId: 'p1', quantity: 1, unitPrice: 0, uom: 'KG', isFree: true, ...GST_18 },
    ]);
  });
});

describe('what is sent of a change', () => {
  it('is nothing while nothing is changed, and else only that', () => {
    expect([orderPatch({}), quotePatch({})]).toEqual([{}, {}]);
    expect(orderPatch({ remarks: 'Call first' })).toEqual({ remarks: 'Call first' });
    expect(Object.keys(orderPatch({ lines: orderEdit(order).lines }))).toEqual(['items']);
  });

  it('empties a day with null', () => {
    expect([orderPatch({ expectedDate: '' }), quotePatch({ validUntil: '' })]).toEqual([{ expectedDate: null }, { validUntil: null }]);
  });

  it('of a quote has no discount and no GST in its lines', () => {
    const { lines } = quoteEdit({ quoteDate: '2027-01-02', validUntil: null, remarks: null, items: [line({ discountAmount: 5 }), free] });
    expect(quotePatch({ lines }).items).toEqual([{ productId: 'p1', quantity: 3, unitPrice: 50, uom: 'KG' }, { productId: 'p1', quantity: 1, unitPrice: 0, uom: 'KG', isFree: true }]);
  });

  it('is previewed only where the total can be another one', () => {
    const { lines } = orderEdit(order);
    expect([previewOfChange(orderPatch({ remarks: 'x', orderDate: '2027-01-03' })), previewOfChange(orderPatch({ remarks: 'x', orderDate: '2027-01-03', lines: lines.slice(0, 1) }))]).toEqual([
      null, { orderDate: '2027-01-03', items: [expect.objectContaining({ productId: 'p1', quantity: 3 })] },
    ]);
  });

  it('asks nothing about lines that nobody has changed', () => {
    expect(changedLineProblems(undefined, true)).toEqual({});
    expect(changedLineProblems([], true)).toEqual({ lines: 'Add at least one product' });
    expect(changedLineProblems(more(orderEdit(order).lines, '0'), true)).toEqual({ 'lines.0.quantity': 'Enter a quantity greater than 0' });
  });
});

describe('a saved line in the editor', () => {
  const product = { id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG', sellingPrice: 60 };

  it('is not one more of a product when it is given away or counts in another unit', () => {
    const lines = [lineOf(free), lineOf({ ...boxed, productId: 'p1' })];
    expect(addProductLine(lines, product).map(({ key, quantity }) => [key, quantity])).toEqual([['l3', '1'], ['l2', '2'], ['p1', '1']]);
    expect(addProductLine([...lines, lineOf(line())], product).map(({ quantity }) => quantity)).toEqual(['1', '2', '4']);
  });

  it('with its price taken out gets no price of another unit', () => {
    const [box, loose] = [lineOf(boxed), lineOf(line())].map((one) => ({ ...one, unitPrice: '' }));
    expect(withRates([box, loose], { l2: 50, l1: 55 }).map(({ defaultPrice }) => defaultPrice)).toEqual([undefined, '55']);
    expect(orderItems([box]).problem).toMatch(/enter the price/);
  });

  it('keeps as many decimals as it was saved with', () => {
    const fine = lineOf(line({ quantity: 0.1255 }));
    expect(lineProblems([fine])).toEqual({});
    expect(lineProblems([{ ...fine, quantity: '0.12555' }])).toEqual({ 'lines.0.quantity': 'Use at most 4 decimals' });
  });
});

describe('whether the lines stand as they were sent', () => {
  const { lines } = orderEdit(order);

  it('is a matter of what is in them, and not of their ids', () => {
    expect([sameOrderLines(lines, again(lines)), sameQuoteLines(lines, again(lines))]).toEqual([true, true]);
    expect([sameOrderLines(more(lines, '4'), again(lines)), sameQuoteLines(more(lines, '4'), again(lines)), sameOrderLines(lines.slice(1), again(lines))]).toEqual([false, false, false]);
    expect(sameOrderLines(more(lines, '3.0'), again(lines))).toBe(true);
  });

  it('counts the order of the lines of an order, and not that of a quote', () => {
    const turned = [...again(lines)].reverse();
    expect([sameOrderLines(lines, turned), sameQuoteLines(lines, turned)]).toEqual([false, true]);
  });

  it('notices another GST, but not that the server has given one to a new line', () => {
    const [first] = lines;
    expect(sameOrderLines([first], [{ ...first, key: 'n', taxes: { ...GST_18, cgstRate: 6, sgstRate: 6 } }])).toBe(false);
    expect(sameOrderLines([{ ...first, taxes: undefined }], [{ ...first, key: 'n' }])).toBe(true);
    expect(sameOrderLines([first], [{ ...first, key: 'n', taxes: { ...GST_18, cgstRate: 0, sgstRate: 0, igstRate: 18 } }])).toBe(true);
  });

  it('takes a price that was left to the server for the one that was sent', () => {
    const added = addProductLine([], { id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG', sellingPrice: 60 });
    const now = [lineOf(line({ id: 'n', quantity: 1, unitPrice: 55 }))];
    expect(sameOrderLines(added, now)).toBe(false);
    expect(sameOrderLines(withSentPrices(added, withRates(added, { p1: 55 })), now)).toBe(true);
    expect(withSentPrices(added, [])).toEqual(added);
  });

  it('does not take what was typed since for what was sent', () => {
    expect(withSentPrices(more(lines, '9'), lines)).toEqual(more(lines, '9'));
    expect(sameOrderLines(withSentPrices(more(lines, '9'), lines), again(lines))).toBe(false);
  });

  it('counts as many decimals of a price as the server keeps', () => {
    const at = (unitPrice: string, other: Partial<SaleLineDraft> = {}) => [{ ...lines[0], unitPrice, ...other }];
    for (const isSame of [sameOrderLines, sameQuoteLines]) {
      expect([isSame(at('8.333'), again(at('8.33'))), isSame(at('8.34'), again(at('8.33')))]).toEqual([true, false]);
      expect(isSame(at('8.333', { isOtherUnit: true }), again(at('8.334', { isOtherUnit: true })))).toBe(false);
    }
    // On the guest house template an order keeps all four.
    expect([sameOrderLines(at('8.333'), again(at('8.33')), true), sameOrderLines(at('8.333'), again(at('8.3330')), true)]).toEqual([false, true]);
  });
});

it('reads out of an answer what a change has to send back', () => {
  const raw = { entryUom: 'BOX', entryQuantity: '2.0000', entryRate: '600.0000', discountAmount: '5.00', isFree: false, cgstRate: '9.0000', sgstRate: '9.0000', igstRate: '0.0000', cessRate: '0', cessPerUnit: '0' };
  expect(savedParts(raw)).toEqual({ entry: { uom: 'BOX', quantity: 2, rate: 600 }, discountAmount: 5, isFree: false, taxes: GST_18 });
  expect(savedParts({ entryUom: null, isFree: true })).toEqual({ entry: null, discountAmount: 0, isFree: true });
});

it('says why it is too late for a change', () => {
  expect([orderIsOver({ soNumber: 'SO-1', status: 'DRAFT' }), orderIsOver({ soNumber: 'SO-1', status: 'CONFIRMED' })]).toEqual([null, 'SO-1 is confirmed by now. Only a draft can be changed.']);
  expect(['DRAFT', 'USER_REQUESTED', 'SENT'].map((status) => quoteIsOver({ quoteNumber: 'Q-1', status }))).toEqual([null, null, 'Q-1 is sent by now, so it can no longer be changed.']);
});
