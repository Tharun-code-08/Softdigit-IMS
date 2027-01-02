import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry } from '../tool-registry';
import { ReadToolsService } from './read-tools.service';

/** An answer for one store names it to somebody who has several: a figure of Town would read as that of the business. */
const owner = (shops: string[], shopId: string | null = shops[0]!) => ({ id: 'u1', role: 'OWNER', companyId: 'c1', shopId, tenantShopIds: shops, permissions: ['report:view', 'product:read'] }) as unknown as RequestUser;

const NAMES: Record<string, string> = { main: 'Main', town: 'Town' };

function setup() {
  const registry = new ToolRegistry();
  const prisma = { shop: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ shopName: NAMES[where.id]! })) } };
  const reports = {
    fastMoving: jest.fn().mockResolvedValue([{ product_code: 'PEN', description: 'Blue pen', total_issued_qty: '12', velocity: '0.4', is_top_velocity_decile: true }]),
    reorderIntelligence: jest.fn().mockResolvedValue({
      summary: { totalProducts: 2, urgent: { count: 1, totalOrderQty: 16 }, warning: { count: 0, totalOrderQty: 0 }, normal: { count: 1, totalOrderQty: 4 } },
      items: [
        { name: 'Blue pen', currentStock: 4, minStockLevel: 20, suggestedOrderQty: 16, shopId: 'main', onOrder: 10, onDraftOrder: 4, requested: 3, lastSupplier: { id: 's1', name: 'Acme Foods' }, lastRate: 8, calculation: { reasoning: 'x'.repeat(200) } },
        { name: 'Pencil', currentStock: 1, minStockLevel: 5, suggestedOrderQty: 4, shopId: 'main', onOrder: 24, onDraftOrder: 0, requested: 0, lastSupplier: null, lastRate: null },
      ],
    }),
  };
  const products = { get: jest.fn().mockResolvedValue({ id: 'p1', description: 'Blue pen', currentStock: 4, totalStock: 30, stockByShop: { main: 26, town: 4 } }) };
  const none = {} as never;
  new ReadToolsService(registry, prisma as never, reports as never, products as never, none, none, none, none, none, none, none).onModuleInit();
  const run = (name: string, user: RequestUser, input: Record<string, unknown> = {}) => registry.get(name)!.handler({ user }, input);
  return { run, prisma, reports };
}

describe('an answer for one store', () => {
  it('says what sells best in which store: the one asked for, else that of the request', async () => {
    const { run, reports } = setup();
    const products = [{ product_code: 'PEN', description: 'Blue pen', total_issued_qty: '12', velocity: '0.4' }];
    expect(await run('top_selling', owner(['main', 'town'], 'town'))).toEqual({ store: 'Town', products });
    expect(await run('top_selling', owner(['main', 'town'], 'town'), { shop_id: 'main' })).toEqual({ store: 'Main', products });
    expect(reports.fastMoving.mock.calls.map(([, asked]) => asked.shop_id)).toEqual(['town', 'main']);
  });

  it('names the store also when nothing was sold there', async () => {
    const { run, reports } = setup();
    reports.fastMoving.mockResolvedValue([]);
    expect(await run('top_selling', owner(['main', 'town'], 'town'))).toEqual({ store: 'Town', products: [] });
  });

  it('says what to reorder in which store, and what is on order already', async () => {
    const { run, reports } = setup();
    expect(await run('reorder_advice', owner(['main', 'town'], null))).toEqual({
      store: 'Main',
      summary: { totalProducts: 2, urgent: 1, warning: 0, normal: 1 },
      items: [
        { name: 'Blue pen', currentStock: 4, minStockLevel: 20, suggestedOrderQty: 16, onOrder: 10, onUnconfirmedOrder: 4, requested: 3, leftToOrder: 6, lastSupplier: 'Acme Foods', lastRate: 8 },
        { name: 'Pencil', currentStock: 1, minStockLevel: 5, suggestedOrderQty: 4, onOrder: 24, requested: 0, leftToOrder: 0 },
      ],
    });
    expect(reports.reorderIntelligence).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ shop_id: 'main', with_orders: true }));
  });

  it('says nothing of it to somebody with one store, and does not look it up', async () => {
    const { run, prisma } = setup();
    expect(await run('top_selling', owner(['main']))).not.toHaveProperty('store');
    expect(await run('reorder_advice', owner(['main']))).not.toHaveProperty('store');
    expect(prisma.shop.findUnique).not.toHaveBeenCalled();
  });
});

describe('the stock of one product', () => {
  it('is that of every store, as in the search, and not that of the request alone', async () => {
    expect(await setup().run('product_details', owner(['main', 'town'], 'town'), { product_id: 'p1' })).toMatchObject({ currentStock: 30, totalStock: 30, stockByShop: { main: 26, town: 4 } });
  });
});
