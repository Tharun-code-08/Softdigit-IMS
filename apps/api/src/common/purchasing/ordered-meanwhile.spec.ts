import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertNotOrderedMeanwhile, ORDERED_MEANWHILE } from './ordered-meanwhile';

const quantity = (value: number | string) => new Prisma.Decimal(value);

/** A shop with rice and dal: what is there, on order and asked for now. */
function shopWith(products: Record<string, { stock?: number; onOrder?: number; requested?: number }>) {
  const ids = Object.keys(products);
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn(async ({ sql }: Prisma.Sql) =>
      sql.includes('still_to_come')
        ? ids.map((id) => ({ shop_id: 's1', product_id: id, on_order: quantity(products[id].onOrder ?? 0), on_draft: null }))
        : ids.map((id) => ({ id, description: id, stock: quantity(products[id].stock ?? 0) })),
    ),
    materialRequestItem: { findMany: jest.fn().mockResolvedValue(ids.map((id) => ({ productId: id, quantity: quantity(products[id].requested ?? 0), orderedQuantity: quantity(0), request: { shopId: 's1' } }))) },
  };
  const order = (seen: Record<string, number> | undefined, lines: (string | undefined)[] = ids) =>
    assertNotOrderedMeanwhile(tx as never, {
      shopId: 's1', field: 'orderQty', items: lines.map((productId) => ({ productId })), seen: seen && Object.entries(seen).map(([productId, shown]) => ({ productId, quantity: shown })),
    });
  return { tx, order };
}

describe('ordering what is low', () => {
  it('goes on when nothing has come since the person looked, and when something was sold', async () => {
    await expect(shopWith({ rice: { stock: 2, onOrder: 20, requested: 5 } }).order({ rice: 27 })).resolves.toBeUndefined();
    await expect(shopWith({ rice: { stock: -1 } }).order({ rice: 2 })).resolves.toBeUndefined();
    // Numbers that were added up on the way: 0.1 + 0.2.
    await expect(shopWith({ rice: { stock: 0.3 } }).order({ rice: 0.30000000000000004 })).resolves.toBeUndefined();
    await expect(shopWith({ rice: { stock: 0.3 } }).order({ rice: 0.1 + 0.19999 })).resolves.toBeUndefined();
  });

  it.each([
    ['is ordered', { stock: 2, onOrder: 20 }, '2 in stock, and 20 ordered or asked for'],
    ['is asked for', { stock: 2, requested: 20 }, '2 in stock, and 20 ordered or asked for'],
    ['has come already', { stock: 22 }, '22 in stock, and 0 ordered or asked for'],
  ])('is refused when more of it %s by now, and the line is marked', async (_what, now, said) => {
    const { order } = shopWith({ dal: { stock: 1 }, rice: now });
    const refused = await order({ dal: 1, rice: 2 }, [undefined, 'dal', 'rice']).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toEqual({
      code: ORDERED_MEANWHILE, message: 'rice: ordered, asked for or received since you looked.', details: [{ path: 'items.2.orderQty', message: `There is more of it by now: ${said}` }],
    });
  });

  it('waits for whoever orders in the same shop before it looks', async () => {
    const { tx, order } = shopWith({ rice: {} });
    await order({ rice: 0 });
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.$queryRaw.mock.invocationCallOrder[0]);
  });

  it('asks nothing for an order that says nothing of it, or of a product that is not on the order', async () => {
    const { tx, order } = shopWith({ rice: { onOrder: 20 } });
    await order(undefined);
    await order({ rice: 0 }, ['dal']);
    expect([tx.$executeRaw, tx.$queryRaw].map((asked) => asked.mock.calls.length)).toEqual([0, 0]);
  });
});
