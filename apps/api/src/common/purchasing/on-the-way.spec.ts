import { Prisma } from '@prisma/client';
import { goodsOnTheWay, lastOrdered, leftToOrder, ON_THE_WAY_DAYS } from './on-the-way';

const quantity = (value: number) => new Prisma.Decimal(value);

function database({ orders = [], requests = [] }: { orders?: unknown[]; requests?: unknown[] }) {
  return { $queryRaw: jest.fn().mockResolvedValue(orders), materialRequestItem: { findMany: jest.fn().mockResolvedValue(requests) } };
}

describe('what is left to order of a suggestion', () => {
  it.each([
    [16, undefined, 16],
    [16, 0, 16],
    [16, 10, 6],
    [16, 16, 0],
    [16, 40, 0],
    // In whole units, as the suggestion.
    [16, 2.5, 14],
  ])('of %d with %s on order is %d', (suggestedOrderQty, onOrder, left) => {
    expect(leftToOrder({ suggestedOrderQty, onOrder })).toBe(left);
  });
});

describe('goods on the way', () => {
  const asked = (productId: string, shopId: string, wanted: number, ordered: number) => ({ productId, quantity: quantity(wanted), orderedQuantity: quantity(ordered), request: { shopId } });

  it('says for each product and shop what is ordered, what of it is a draft, and what is asked for', async () => {
    const db = database({
      orders: [
        { shop_id: 's1', product_id: 'rice', on_order: quantity(30), on_draft: quantity(10) },
        { shop_id: 's2', product_id: 'rice', on_order: quantity(5), on_draft: null },
      ],
      requests: [asked('rice', 's1', 12, 5), asked('rice', 's1', 3, 0), asked('dal', 's1', 8, 8)],
    });
    const of = await goodsOnTheWay(db as never, ['s1', 's2'], ['rice', 'dal']);
    const plain = (productId: string, shopId: string) => {
      const { onOrder, onDraftOrder, requested, isRequested } = of(productId, shopId);
      return [Number(onOrder), Number(onDraftOrder), Number(requested), isRequested];
    };
    // What is ordered from a request counts as ordered, and no more as asked for.
    expect(plain('rice', 's1')).toEqual([30, 10, 10, true]);
    expect(plain('rice', 's2')).toEqual([5, 0, 0, false]);
    expect(plain('dal', 's1')).toEqual([0, 0, 0, true]);
    expect(plain('dal', 's2')).toEqual([0, 0, 0, false]);
  });

  it('counts draft and confirmed orders that are not older than 90 days, and requests that are still open', async () => {
    const db = database({});
    // In India it is the 2nd of January already.
    await goodsOnTheWay(db as never, ['s1'], ['rice'], new Date('2027-01-01T20:00:00Z'));
    const query = db.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.sql).toMatch(/poh\.status IN \('DRAFT', 'CONFIRMED'\) AND poh\.po_date >= \?::date AND/);
    expect(ON_THE_WAY_DAYS).toBe(90);
    expect(query.values).toEqual(expect.arrayContaining(['2026-10-04', ['s1'], ['rice']]));
    expect(db.materialRequestItem.findMany.mock.calls[0][0].where).toEqual({ productId: { in: ['rice'] }, request: { status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'] }, shopId: { in: ['s1'] } } });
  });

  it('asks nothing when there is nothing to ask for', async () => {
    const db = database({});
    await goodsOnTheWay(db as never, ['s1'], []);
    await goodsOnTheWay(db as never, [], ['rice']);
    expect((await lastOrdered(db as never, ['s1'], []))('rice', 's1')).toBeNull();
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.materialRequestItem.findMany).not.toHaveBeenCalled();
  });
});

describe('who sold it last', () => {
  it('answers by product and shop, also for a supplier who is not in the list', async () => {
    const db = database({
      orders: [
        { shop_id: 's1', product_id: 'rice', supplier_id: 'sup-1', supplier_name: 'Sri Traders', rate: quantity(210) },
        { shop_id: 's2', product_id: 'rice', supplier_id: null, supplier_name: 'Kumar', rate: quantity(198.5) },
      ],
    });
    const last = await lastOrdered(db as never, ['s1', 's2'], ['rice', 'dal']);
    expect(last('rice', 's1')).toEqual({ supplier: { id: 'sup-1', name: 'Sri Traders' }, rate: quantity(210) });
    expect(last('rice', 's2')?.supplier).toEqual({ id: null, name: 'Kumar' });
    expect(last('dal', 's1')).toBeNull();
    const { sql } = db.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    // The last price stays the last price, however long ago it was.
    expect(sql).not.toContain('poh.po_date >=');
    expect(sql).toContain("poh.status = 'CONFIRMED'");
    expect(sql).toContain('poh.one_time_supplier_name IS NULL');
  });
});
