import { encodePoRemarks, type PoDocumentMeta } from '../pdf/po-remarks';
import { receiptRate, receivedWithoutGst } from './receipt-rate';

const remarks = (document: PoDocumentMeta) => encodePoRemarks('Before Diwali', document);
const order = (document: PoDocumentMeta, ...items: Array<{ productId: string; rate: number; entryRate?: number; entryFactor?: number }>) => ({ remarks: remarks(document), items });

describe('what goods cost when they are received on an order', () => {
  // The website's form gives the same for these: po-receipt-units.test.ts.
  it.each([
    [118, 18, 100],
    [100, 18, 84.75],
    [99.99, 5, 95.23],
    [40, 0, 40],
  ])('%d with %d%% GST in it costs %d', (rate, taxPercent, cost) => {
    expect(receiptRate(order({ pricesIncludeTax: true, lineItemTaxes: [{ productId: 'p1', taxPercent }] }, { productId: 'p1', rate }), 0)).toBe(cost);
  });

  it('is the price of the order when that is without GST, or says nothing of it', () => {
    const plain = order({ lineItemTaxes: [{ productId: 'p1', taxPercent: 18 }] }, { productId: 'p1', rate: 118 });
    expect([receiptRate(plain, 0), receivedWithoutGst(plain)]).toEqual([118, false]);
    for (const text of [null, undefined, 'Call before you come']) expect(receiptRate({ remarks: text, items: plain.items }, 0)).toBe(118);
    const noRate = order({ pricesIncludeTax: true }, { productId: 'p1', rate: 118 });
    expect([receiptRate(noRate, 0), receivedWithoutGst(noRate)]).toEqual([118, false]);
  });

  it('goes by line: two lines of one product can have two rates of GST', () => {
    const two = order({ pricesIncludeTax: true, lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 18 }, { lineIndex: 1, productId: 'p1', taxPercent: 5 }] }, { productId: 'p1', rate: 118 }, { productId: 'p1', rate: 105 });
    expect([receiptRate(two, 0), receiptRate(two, 1), receivedWithoutGst(two)]).toEqual([100, 100, true]);
  });

  it('takes the GST off the price of a box, so that whole boxes cost what the website says', () => {
    const boxes = order({ pricesIncludeTax: true, lineItemTaxes: [{ productId: 'p1', taxPercent: 18 }] }, { productId: 'p1', rate: 50, entryRate: 600, entryFactor: 12 });
    // 600 is 508.47 without GST.
    expect(receiptRate(boxes, 0)).toBe(42.3725);
    expect(Math.round(receiptRate(boxes, 0) * 24 * 100) / 100).toBe(1016.94);
  });

  it('goes by the price of a box without GST too, as the order keeps the price of a piece rounded', () => {
    const box = { remarks: null, items: [{ productId: 'p1', rate: 8.33, entryRate: 100, entryFactor: 12 }] };
    expect(Math.round(receiptRate(box, 0) * 12 * 100) / 100).toBe(100);
  });

  it('goes by the price of a kilo when grams were ordered: a gram at 4 paise would make the kilo cost 40', () => {
    const grams = order({ pricesIncludeTax: true, lineItemTaxes: [{ productId: 'p1', taxPercent: 18 }] }, { productId: 'p1', rate: 45, entryRate: 0.045, entryFactor: 0.001 });
    expect(receiptRate(grams, 0)).toBe(38.14);
  });
});
