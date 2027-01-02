import { describe, expect, it } from 'vitest';
import { orderTotals } from './po-form';
import { daysIn, leftFrom, lowestLines, lowestQuotes, matchesSearch, notAnswered, quotedLines, requestStatus, requestText, sentQuotes, totalOf, toQuoteRequest, toSupplierQuote, whyNotOrdered, type QuoteRequest } from './supplier-quotes';

/** As the server sends it, with more in it than the phone is to keep. */
const answer = (more: object = {}) => ({
  id: 'q1', rfqNumber: 'RFQ-12', title: 'Prices for rice', shopId: 's1', shop: { id: 's1', shopName: 'Main shop' }, status: 'POSTED', closedAt: null, deadline: '2027-01-10T00:00:00.000Z',
  suppliers: [['sri', 'Sri Traders'], ['kumar', 'Kumar Agencies'], ['anand', 'Anand & Co']].map(([id, supplierName]) => ({ supplierId: id, supplier: { id, supplierName, bankAccount: '1234' } })),
  items: [
    { id: 'r1', productId: 'rice', description: null, quantity: '20', uom: 'BAG', product: { description: 'Rice 5 kg' } },
    { id: 'r2', productId: 'dal', description: 'Toor dal', quantity: '50', uom: 'KG', product: null },
  ],
  fulfillment: { posCreated: 0, maxPos: 2, lines: [{ rfqItemId: 'r1', remainingQty: 20 }, { rfqItemId: 'r2', remainingQty: 50 }] },
  ...more,
});
const ordered = (rice: number, dal: number, posCreated: number) => ({ fulfillment: { posCreated, maxPos: 2, lines: [{ rfqItemId: 'r1', remainingQty: rice }, { rfqItemId: 'r2', remainingQty: dal }] } });
const request = (more: object = {}): QuoteRequest => toQuoteRequest(answer(more));
const line = (rfqItemId: string | null, productId: string | null, quantity: number, uom: string, unitPrice: number, id = `${rfqItemId}-${unitPrice}`) => ({ id, rfqItemId, productId, description: productId, quantity: String(quantity), uom, unitPrice: String(unitPrice), lineValue: String(quantity * unitPrice), product: null });
const quote = (supplier: string, lines: object[], more: object = {}) => toSupplierQuote({ id: `quote-${supplier}`, status: 'POSTED', notes: 'Lead time: 3 days', supplier: { id: supplier, supplierName: supplier }, items: lines, ...more });
const sri = quote('sri', [line('r1', 'rice', 20, 'BAG', 210), line('r2', 'dal', 50, 'KG', 128)]);
const anand = quote('anand', [line('r1', 'rice', 20, 'BAG', 205), line('r2', 'dal', 50, 'KG', 140)]);
/** Cheaper, as one product is missing. */
const kumar = quote('kumar', [line('r1', 'rice', 20, 'BAG', 200)]);

describe('the quotes of suppliers', () => {
  it('keep nothing of a supplier but the name', () => {
    expect(request().suppliers).toEqual([{ id: 'sri', name: 'Sri Traders' }, { id: 'kumar', name: 'Kumar Agencies' }, { id: 'anand', name: 'Anand & Co' }]);
    expect(JSON.stringify([request(), sri])).not.toContain('1234');
    expect(request().items.map(({ name }) => name)).toEqual(['Rice 5 kg', 'Toor dal']);
  });

  it('count once they were sent and say something', () => {
    const quotes = [sri, { ...kumar, status: 'DRAFT' }, { ...anand, lines: [] }];
    expect(sentQuotes(quotes)).toEqual([sri]);
    expect(notAnswered(request(), [sri])).toEqual(['Kumar Agencies', 'Anand & Co']);
    expect([daysIn('By truck\nLead time: 12 days'), daysIn('soon'), daysIn(null)]).toEqual([12, null, null]);
  });

  it('are the lowest only among those who quoted everything, for the same quantities', () => {
    expect([sri, anand, kumar].map(totalOf)).toEqual([10600, 11100, 4000]);
    expect([...lowestQuotes(request(), [sri, anand, kumar])]).toEqual(['quote-sri']);
    const half = quote('kumar', [line('r1', 'rice', 10, 'BAG', 200), line('r2', 'dal', 50, 'KG', 100)]);
    expect([...lowestQuotes(request(), [sri, half])]).toEqual(['quote-sri']);
    const free = quote('kumar', [line('r1', 'rice', 20, 'BAG', 0), line('r2', 'dal', 50, 'KG', 100)]);
    expect([...lowestQuotes(request(), [anand, free])]).toEqual(['quote-anand']);
    // 50 grams are not 50 kilos.
    const inGrams = quote('kumar', [line('r1', 'rice', 20, 'BAG', 200), line('r2', 'dal', 50, 'G', 1)]);
    expect([...lowestQuotes(request(), [sri, inGrams])]).toEqual(['quote-sri']);
    // Nobody to compare with, and nobody who quoted everything.
    expect([lowestQuotes(request(), [sri]).size, lowestQuotes(request(), [kumar, half]).size]).toEqual([0, 0]);
  });

  it('have a lowest price in each line, in the unit that was asked for', () => {
    expect([...lowestLines(request(), [sri, anand, kumar])]).toEqual(['r1-200', 'r2-128']);
    const inGrams = quote('kumar', [line('r2', 'dal', 50, 'G', 1)]);
    expect([...lowestLines(request(), [sri, inGrams])]).toEqual([]);
  });
});

describe('how a request stands', () => {
  it('is said in one word', () => {
    const word = (more: object) => requestStatus(request(more)).label;
    expect([word({}), word({ status: 'DRAFT' }), word(ordered(0, 50, 1)), word(ordered(0, 0, 2)), word({ closedAt: '2027-01-03T10:00:00.000Z' }), word({ ...ordered(0, 0, 2), closedAt: '2027-01-03T10:00:00.000Z' })]).toEqual([
      'Waiting for quotes', 'Not sent', 'Partly ordered', 'Ordered', 'Closed', 'Ordered',
    ]);
    expect(requestText(request(), 'Main shop')).toBe('Prices for rice · 3 suppliers · 2 products · answers until 10 Jan 2027 · Main shop');
    expect([matchesSearch(request(), ' rfq-12'), matchesSearch(request(), 'anand'), matchesSearch(request(), ''), matchesSearch(request(), 'sugar')]).toEqual([true, true, true, false]);
  });

  it('says why nothing more can be ordered', () => {
    const why = (more: object) => whyNotOrdered(request(more));
    expect([why({}), why(ordered(5, 50, 1))]).toEqual([null, null]);
    expect([why({ status: 'DRAFT' }), why(ordered(0, 0, 1)), why({ closedAt: '2027-01-03T10:00:00.000Z' })]).toEqual([expect.stringMatching(/not sent/), expect.stringMatching(/is ordered/), expect.stringMatching(/is closed/)]);
    // Two orders of two lines, although 5 are left.
    expect(why(ordered(5, 0, 2))).toMatch(/as many orders as it has products/);
  });
});

describe('an order from a quote', () => {
  const product = (id: string, uom: string, more: object = {}) => ({ id, productCode: id.toUpperCase(), description: id, uom, category: 'Grocery', purchasePrice: 999, gstRate: 5, isActive: true, ...more });
  const products = new Map([product('rice', 'bag'), product('dal', 'KG', { effectiveGstRate: 12 })].map((one) => [one.id, one]));

  it('has the price of the supplier, the GST of the product, and no more than is left', () => {
    const { lines, leftOut } = quotedLines(sri, request(ordered(8, 50, 1)), products);
    expect(lines.map(({ orderQty, rate, taxPercent, rfqItemId, most }) => [orderQty, rate, taxPercent, rfqItemId, most])).toEqual([['8', '210', '5', 'r1', 8], ['50', '128', '12', 'r2', 50]]);
    expect(leftOut).toEqual([]);
    // 8 × 210 and 50 × 128, with 5% and 12% on top.
    expect(orderTotals(lines)).toEqual({ subtotal: 8080, taxTotal: 84 + 768, grandTotal: 8932 });
  });

  it('has no more than was offered, and nothing that is ordered already', () => {
    const offered = quote('kumar', [line('r1', 'rice', 12, 'BAG', 200), line('r2', 'dal', 50, 'KG', 100)]);
    expect([...leftFrom(offered, request(ordered(20, 0, 1)))]).toEqual([['r1', 12]]);
    expect(quotedLines(offered, request(ordered(20, 0, 1)), products)).toMatchObject({ lines: [{ orderQty: '12' }], leftOut: [] });
  });

  it('has what is left without the small errors of adding decimals', () => {
    const tenths = quote('kumar', [line('r1', 'rice', 20, 'BAG', 200)]);
    expect(quotedLines(tenths, request(ordered(0.3 - 0.1, 0, 1)), products).lines[0]).toMatchObject({ orderQty: '0.2', most: 0.2 });
    expect(requestStatus(request(ordered(0.3 - 0.1 - 0.2, 0, 2))).label).toBe('Ordered');
  });

  it('leaves out what was asked for in another unit, where the numbers say nothing of each other', () => {
    const inBags = quote('sri', [line('r1', 'rice', 60, 'BAG', 210)]);
    const items = [{ id: 'r1', productId: 'rice', description: null, quantity: '5', uom: 'BOX', product: null }];
    expect(quotedLines(inBags, request({ items, ...ordered(5, 0, 0) }), products)).toEqual({ lines: [], leftOut: [expect.stringMatching(/quoted in BAG, and asked for in BOX/)] });
  });

  it('has two lines for one product that was asked for twice', () => {
    const twice = quote('sri', [line('r1', 'rice', 20, 'BAG', 210), line('r2', 'rice', 50, 'BAG', 190)]);
    const items = ['20', '50'].map((quantity, index) => ({ id: `r${index + 1}`, productId: 'rice', description: null, quantity, uom: 'BAG', product: null }));
    expect(quotedLines(twice, request({ items }), products).lines.map(({ key, productId, rate }) => [key, productId, rate])).toEqual([['quote-r1', 'rice', '210'], ['quote-r2', 'rice', '190']]);
  });

  it('leaves out what it cannot order, and says why', () => {
    const odd = quote('sri', [line('r1', 'rice', 2, 'BOX', 2000), line('r2', null, 50, 'KG', 128), line(null, 'dal', 1, 'KG', 9)]);
    expect(quotedLines(odd, request(), products)).toEqual({ lines: [], leftOut: [expect.stringMatching(/quoted in BOX, and kept in bag/), expect.stringMatching(/no product of yours/), expect.stringMatching(/no product of yours/)] });
    const off = new Map([['rice', product('rice', 'BAG', { isActive: false })]]);
    expect(quotedLines(sri, request(), off)).toMatchObject({ lines: [], leftOut: [expect.stringMatching(/^rice: it is switched off/), expect.stringMatching(/^dal: it is switched off/)] });
    expect(quotedLines(quote('sri', [line('r1', 'rice', 20, 'BAG', 0)]), request(), products).leftOut).toEqual([expect.stringMatching(/no price/)]);
  });
});
