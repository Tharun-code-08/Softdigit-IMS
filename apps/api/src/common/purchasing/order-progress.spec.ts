import { Prisma } from '@prisma/client';
import { countOrdersToReceive, leftOnLines, orderProgress, ordersInState, receiptState, stillToComeByLine, TO_RECEIVE, valueToCome, type OrderPapers } from './order-progress';

const papers = (status: string, ...lines: Array<[productId: string, quantity: number]>) => ({ status, items: lines.map(([productId, quantity]) => ({ productId, quantity: new Prisma.Decimal(quantity) })) });
const line = (productId: string, orderQty: number) => ({ productId, orderQty: new Prisma.Decimal(orderQty) });

/** One row for each product: ordered, received, sent back, still to come. */
const figures = (order: OrderPapers) =>
  Object.fromEntries([...orderProgress(order)].map(([productId, product]) => [productId, [product.ordered, product.received, product.sentBack, product.stillToCome].map(Number)]));
const byLine = (order: OrderPapers) => stillToComeByLine(order.items, orderProgress(order)).map(Number);
const state = (order: OrderPapers) => receiptState(orderProgress(order));

describe('what of an order has come', () => {
  it('counts posted receipts only, by product', () => {
    const order = { items: [line('rice', 20), line('dal', 5)], goodsReceipts: [papers('POSTED', ['rice', 6], ['rice', 2]), papers('DRAFT', ['rice', 12], ['dal', 5]), papers('POSTED', ['dal', 5])] };
    expect(figures(order)).toEqual({ rice: [20, 8, 0, 12], dal: [5, 5, 0, 0] });
    expect(state(order)).toBe('PARTIALLY_RECEIVED');
  });

  it('shares what came among the lines of one product, the first line first, and decides the state by product', () => {
    const items = [line('rice', 10), line('dal', 1), line('rice', 5)];
    const came = (rice: number) => ({ items, goodsReceipts: [papers('POSTED', ['rice', rice], ['dal', 1])] });
    expect([byLine(came(4)), state(came(4))]).toEqual([[6, 0, 5], 'PARTIALLY_RECEIVED']);
    expect([byLine(came(12)), state(came(12))]).toEqual([[0, 0, 3], 'PARTIALLY_RECEIVED']);
    expect([byLine(came(15)), state(came(15))]).toEqual([[0, 0, 0], 'FULLY_RECEIVED']);
  });

  it('reads what is left on each line from an order as it is given out, also when one product stands on two', () => {
    const items = [{ orderQty: 10 }, { orderQty: 5 }];
    expect(leftOnLines({ items, receiptProgress: [{ remainingQty: 7 }, { remainingQty: 5 }] })).toEqual([7, 5]);
    expect(leftOnLines({ items, receiptProgress: [{ remainingQty: 0 }, { remainingQty: '3' }] })).toEqual([0, 3]);
    expect([leftOnLines({ items, receiptProgress: [] }), leftOnLines({ items })]).toEqual([[10, 5], [10, 5]]);
  });

  it.each(['POSTED', 'ACKNOWLEDGED', 'DONE'])('has goods come again that went back on a return that is %s', (status) => {
    const order = { items: [line('rice', 10)], goodsReceipts: [papers('POSTED', ['rice', 10])], supplierReturns: [papers(status, ['rice', 4])] };
    expect(figures(order)).toEqual({ rice: [10, 10, 4, 4] });
    expect(state(order)).toBe('PARTIALLY_RECEIVED');
  });

  it.each(['DRAFT', 'SUBMITTED', 'CANCELLED'])('keeps goods that are still in the shop: a return that is %s', (status) => {
    const order = { items: [line('rice', 10)], goodsReceipts: [papers('POSTED', ['rice', 10])], supplierReturns: [papers(status, ['rice', 4])] };
    expect(figures(order)).toEqual({ rice: [10, 10, 0, 0] });
    expect(state(order)).toBe('FULLY_RECEIVED');
  });

  it('is as new again once everything went back, and never below nothing', () => {
    const back = { items: [line('rice', 5)], goodsReceipts: [papers('POSTED', ['rice', 5])], supplierReturns: [papers('DONE', ['rice', 5])] };
    expect([figures(back), state(back)]).toEqual([{ rice: [5, 5, 5, 5] }, 'CONFIRMED']);
    // An older order may hold more than was ordered.
    const tooMuch = { items: [line('rice', 5)], goodsReceipts: [papers('POSTED', ['rice', 8])] };
    expect([figures(tooMuch), byLine(tooMuch), state(tooMuch)]).toEqual([{ rice: [5, 8, 0, 0] }, [0], 'FULLY_RECEIVED']);
  });

  it('works to four decimals without a rest', () => {
    const order = { items: [line('oil', 0.3)], goodsReceipts: [papers('POSTED', ['oil', 0.1]), papers('POSTED', ['oil', 0.2])] };
    expect([byLine(order), state(order)]).toEqual([[0], 'FULLY_RECEIVED']);
  });
});

describe('orders by state, in SQL', () => {
  const ask = (rows: unknown[]) => {
    const $queryRaw = jest.fn().mockResolvedValue(rows);
    return { db: { $queryRaw } as never, asked: () => $queryRaw.mock.calls[0][0] as Prisma.Sql };
  };

  it('asks for the states and the shops, and for the whole company when no shop is named', async () => {
    const { db, asked } = ask([{ id: 'po-1' }]);
    await expect(ordersInState(db, TO_RECEIVE, ['s1'])).resolves.toEqual(['po-1']);
    expect(asked().values).toEqual(expect.arrayContaining([['s1'], 'CONFIRMED', 'PARTIALLY_RECEIVED', 'POSTED', 'ACKNOWLEDGED', 'DONE']));
    expect(asked().values).not.toContain('FULLY_RECEIVED');

    const company = ask([]);
    await ordersInState(company.db, ['FULLY_RECEIVED']);
    expect(company.asked().sql).not.toContain('shop_id = ANY');
  });

  it('gives what is to come as an amount, each line for itself, and nothing without an order', async () => {
    const { db, asked } = ask([{ value: '27.00' }]);
    await expect(valueToCome(db, Prisma.sql`poh.status = 'CONFIRMED'`)).resolves.toBe(27);
    expect(asked().sql).toMatch(/OVER \(PARTITION BY poi\.po_header_id, poi\.product_id ORDER BY poi\.created_at, poi\.id\)/);
    // What went back on a return counts as to come again.
    expect(asked().values).toEqual(expect.arrayContaining(['POSTED', 'ACKNOWLEDGED', 'DONE']));
    await expect(valueToCome(ask([{ value: null }]).db, Prisma.sql`FALSE`)).resolves.toBe(0);
  });

  it('counts for no shop when there is none', async () => {
    const { db, asked } = ask([{ pending: 3 }]);
    await expect(countOrdersToReceive(db, [])).resolves.toBe(3);
    expect(asked().sql).toContain('shop_id = ANY');
    expect(asked().values).toContainEqual([]);
  });
});
