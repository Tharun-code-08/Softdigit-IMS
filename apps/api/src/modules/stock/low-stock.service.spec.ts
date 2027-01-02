import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertRegisteredAndValid } from '../../common/event-platform/schema-registry';
import { LowStockService, type StockLeft } from './low-stock.service';

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [SHOP, COMPANY, RICE, DAL, SALT] = [id(1), id(2), id(3), id(4), id(5)];
const d = (n: number) => new Prisma.Decimal(n);
/** A product at its minimum or below it, as the query answers it: `stock` is what is there after the posting. */
const low = (productId: string, name: string, stock: number, minimum = 10) => ({ product_id: productId, product_name: name, uom: 'BAG', minimum: d(minimum), stock: d(stock), shop_name: 'Main shop', company_id: COMPANY });

describe('LowStockService', () => {
  const posted = (left: StockLeft['left']): StockLeft => ({ shopId: SHOP, userId: 'cashier', document: { type: 'POS_SALE', number: 'INV-12' }, left });

  function setup(rows: ReturnType<typeof low>[]) {
    const steps: string[] = [];
    const tx = { $executeRawUnsafe: jest.fn(async (sql: string) => void steps.push(sql)), $queryRaw: jest.fn().mockResolvedValue(rows) };
    // The real check of the event's fields: a payload that the registry refuses would be lost here as in the app.
    const emit = jest.fn(async (_tx: unknown, event: { eventType: string; eventVersion: number; payload: Record<string, unknown> }) => assertRegisteredAndValid(event.eventType, event.eventVersion, event.payload));
    const counted = jest.fn();
    const service = new LowStockService({ emit } as never, { notificationDeliveries: { inc: counted } } as never);
    const told = () => emit.mock.calls.map(([, event]) => event.payload);
    return { service, tx: tx as never, query: tx.$queryRaw, steps, emit, told, counted };
  }

  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('tells of a product that this document took to its minimum, with the figures after it', async () => {
    const { service, tx, emit, steps } = setup([low(RICE, 'Basmati rice', 9)]);
    await service.announce(tx, posted([{ productId: RICE, quantity: d(2) }]));
    expect(emit).toHaveBeenCalledWith(tx, {
      eventType: 'stock.fell-below-minimum', eventVersion: 1, aggregateType: 'Product', aggregateId: RICE, companyId: COMPANY, actorId: 'cashier',
      payload: {
        productId: RICE, productName: 'Basmati rice', shopId: SHOP, critical: false, currentStock: 9, shopName: 'Main shop', minStock: 10, uom: 'BAG',
        document: { type: 'POS_SALE', number: 'INV-12' }, together: 1, isFirst: true,
      },
    });
    expect(steps).toEqual(['SAVEPOINT sp_low_stock', 'RELEASE SAVEPOINT sp_low_stock']);
  });

  it('counts reaching the minimum exactly, and says nothing of what was there before', async () => {
    const exactly = setup([low(RICE, 'Rice', 10)]);
    await exactly.service.announce(exactly.tx, posted([{ productId: RICE, quantity: 1 }]));
    expect(exactly.told()).toHaveLength(1);

    // From 10 to 9, and from low to nothing: it was told when it got there.
    for (const row of [low(RICE, 'Rice', 9), low(RICE, 'Rice', 0)]) {
      const before = setup([row]);
      await before.service.announce(before.tx, posted([{ productId: RICE, quantity: 10 - Number(row.stock) }]));
      expect(before.told()).toEqual([]);
    }
  });

  it('adds up a product that stands on two lines: 12 less 1 and 2', async () => {
    const { service, tx, query, told } = setup([low(RICE, 'Rice', 9)]);
    await service.announce(tx, posted([{ productId: RICE, quantity: d(1) }, { productId: RICE, quantity: d(2) }]));
    expect(told()).toEqual([expect.objectContaining({ productId: RICE, currentStock: 9, together: 1 })]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('calls it critical when nothing is left', async () => {
    const { service, tx, told } = setup([low(RICE, 'Rice', 0), low(DAL, 'Dal', 0.5)]);
    await service.announce(tx, posted([{ productId: RICE, quantity: 40 }, { productId: DAL, quantity: 40 }]));
    expect(told().map(({ critical }) => critical)).toEqual([true, false]);
  });

  it('asks once for all products of a document, and numbers what it tells', async () => {
    const { service, tx, query, told } = setup([low(DAL, 'Dal', 1), low(RICE, 'Rice', 2), low(SALT, 'Salt', 9)]);
    await service.announce(tx, posted([{ productId: RICE, quantity: 20 }, { productId: DAL, quantity: 20 }, { productId: SALT, quantity: 1 }]));
    expect(query).toHaveBeenCalledTimes(1);
    // Salt was at its minimum already.
    expect(told().map(({ productName, together, isFirst }) => [productName, together, isFirst])).toEqual([['Dal', 2, true], ['Rice', 2, false]]);
  });

  it('asks nothing for a document that took nothing', async () => {
    const { service, tx, query, steps } = setup([]);
    await service.announce(tx, posted([]));
    expect([query.mock.calls.length, steps.length]).toEqual([0, 0]);
  });

  it('never stops the posting: what failed is undone by itself', async () => {
    const { service, tx, emit, steps, counted } = setup([low(RICE, 'Rice', 9)]);
    emit.mockRejectedValue(new Error('the outbox is full'));
    await expect(service.announce(tx, posted([{ productId: RICE, quantity: 5 }]))).resolves.toBeUndefined();
    expect(steps).toEqual(['SAVEPOINT sp_low_stock', 'ROLLBACK TO SAVEPOINT sp_low_stock']);
    expect(counted).toHaveBeenCalledWith({ channel: 'IN_APP', outcome: 'FAILED' });
  });

  it('passes on a conflict of two transactions, as the caller tries again then', async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: 'test' });
    const { service, tx, query } = setup([]);
    query.mockRejectedValue(conflict);
    await expect(service.announce(tx, posted([{ productId: RICE, quantity: 5 }]))).rejects.toBe(conflict);
  });
});
