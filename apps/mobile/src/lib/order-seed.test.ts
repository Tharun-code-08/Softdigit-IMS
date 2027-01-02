import { describe, expect, it } from 'vitest';
import { halfTypedQuestion, leaveSeed, linesMeanwhile, lowStockSeen, notAddedText, seedLine, takeSeed, unseenSeed, withSeeded, type OrderSeed } from './order-seed';

const rice = { productId: 'p1', name: 'Rice', currentStock: 2, minStockLevel: 10, reorderQty: null, onOrder: 0, requested: 0 };
const seed: OrderSeed = { shopId: 's1', supplier: null, lines: [seedLine(rice)] };

describe('what a form begins with', () => {
  it('is how much is missing, and what the person saw', () => {
    expect(seedLine(rice)).toEqual({ productId: 'p1', name: 'Rice', quantity: 8, onTheWay: 0, seen: 2 });
    expect(seedLine({ ...rice, onOrder: 5, requested: 1 })).toEqual({ productId: 'p1', name: 'Rice', quantity: 2, onTheWay: 6, seen: 8 });
    // Enough is coming, and the person wants more all the same.
    expect(seedLine({ ...rice, onOrder: 24 })).toMatchObject({ quantity: 1, seen: 26 });
    expect(unseenSeed(seedLine(rice))).toEqual({ productId: 'p1', name: 'Rice', quantity: 8 });
  });

  it('is taken once, by its own form, and not any more when it was left behind', () => {
    leaveSeed('order', seed, 1000);
    expect([takeSeed('request', 1001), takeSeed('order', 1001), takeSeed('order', 1002)]).toEqual([null, seed, null]);
    leaveSeed('order', seed, 1000);
    expect(takeSeed('order', 60_000)).toBeNull();
  });

  it('is added to what is there, and a product that is there keeps its line', () => {
    const typed = [{ productId: 'p1', quantity: '5' }, { productId: undefined, quantity: '1' }];
    expect(withSeeded(typed, [{ productId: 'p1', quantity: '8' }, { productId: 'p2', quantity: '3' }])).toEqual([...typed, { productId: 'p2', quantity: '3' }]);
  });

  it('is asked about when something is half typed, and can only be added for the same shop', () => {
    const question = halfTypedQuestion('purchase order', { lines: 3, isSameShop: true, many: 2 });
    expect([question.title, question.message, question.choices.map(({ value }) => value)]).toEqual(['A purchase order with 3 lines is half typed', 'Add these 2 products to it?', ['add', 'new', 'leave']]);
    const other = halfTypedQuestion('material request', { lines: 0, isSameShop: false, many: 1 });
    expect([other.title, other.message, other.choices.map(({ value }) => value)]).toEqual(['A material request is half typed', 'It is for another shop, so this product can’t be added to it.', ['new', 'leave']]);
    expect(question.choices.filter(({ isDanger }) => isDanger).map(({ value }) => value)).toEqual(['new']);
  });

  it('names what could not be added', () => {
    expect([notAddedText(['Dal']), notAddedText(['Dal', 'Salt'])]).toEqual(['Not added: Dal. It is switched off, or could not be read.', 'Not added: Dal, Salt. They are switched off, or could not be read.']);
  });
});

describe('ordering it once', () => {
  it('sends what was seen of each, and nothing for lines that were added by hand', () => {
    expect(lowStockSeen([{ productId: 'p1', seen: 2 }, { productId: 'p2' }, { seen: 4 }, { productId: 'p3', seen: 0 }])).toEqual({ lowStockSeen: [{ productId: 'p1', quantity: 2 }, { productId: 'p3', quantity: 0 }] });
    expect(lowStockSeen([{ productId: 'p2' }])).toEqual({});
  });

  it('knows the lines that a refusal is about', () => {
    expect([...linesMeanwhile({ 'items.2.orderQty': 'There is more', 'items.10.orderQty': 'Here too', shopId: 'No', items: 'None' })]).toEqual([[2, 'There is more'], [10, 'Here too']]);
  });
});
