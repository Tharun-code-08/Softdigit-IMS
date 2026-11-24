import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Order = { id: string; status: string; items: { id: string }[]; stockReservations?: { quantity: string; status: string; releaseReason: string | null }[] };
type Listed = { id: string; currentStock: number; reservedStock: number; availableStock: number };

/**
 * B3.5a: stock reservations (dispatch module). Confirming an order holds its stock; nothing else can take held
 * stock; shipping uses it up; cancelling or closing short releases the rest. With the module off nothing changes.
 */
describe('Stock reservations (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const turnOnDispatch = async (ctx: WorkflowContext) => {
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'dispatch', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
  };
  const receive = async (ctx: WorkflowContext, quantity: number) => {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'Res Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 10 })] })).id;
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`));
  };
  const order = async (ctx: WorkflowContext, quantity: number) =>
    ok<Order>(await authed(app, ctx.token).post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity, uom: 'PCS', unitPrice: 50, taxRate: 0 }] }));
  const issue = (ctx: WorkflowContext, quantity: number) =>
    authed(app, ctx.token).post('/api/v1/goods-issues').send({ giDate: todayDateString(), shopId: ctx.shopId, issueType: 'Other', issueReason: 'Sample', items: [{ productId: ctx.productId, quantity, uom: 'PCS' }] });
  const stock = async (ctx: WorkflowContext) => ok<Listed[]>(await authed(app, ctx.token).get(`/api/v1/products?shop_id=${ctx.shopId}&limit=50`)).find((p) => p.id === ctx.productId)!;

  it('holds stock for confirmed orders, guards it, and releases it as orders ship, cancel or close', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await turnOnDispatch(ctx);
    const base = (await stock(ctx)).currentStock;
    await receive(ctx, 10);

    // Confirming holds 6: 4 left to sell.
    const first = await order(ctx, 6);
    const confirmed = ok<Order>(await api.post(`/api/v1/sales-orders/${first.id}/confirm`));
    expect(confirmed.status).toBe('CONFIRMED');
    expect(await stock(ctx)).toMatchObject({ currentStock: base + 10, reservedStock: 6, availableStock: base + 4 });

    // A second order for more than is free is refused and stays a draft.
    const second = await order(ctx, base + 5);
    const refused = await api.post(`/api/v1/sales-orders/${second.id}/confirm`);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toMatch(/reserved for other orders/);
    expect(ok<Order>(await api.get(`/api/v1/sales-orders/${second.id}`)).status).toBe('DRAFT');

    // Other outflows can't take held stock: an issue of more than is free is refused; within what's free it goes.
    const greedy = ok<{ id: string }>(await issue(ctx, base + 5));
    const blocked = await api.post(`/api/v1/goods-issues/${greedy.id}/post`);
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('RESERVED_STOCK');
    const fine = ok<{ id: string }>(await issue(ctx, base + 4));
    ok(await api.post(`/api/v1/goods-issues/${fine.id}/post`));
    expect(await stock(ctx)).toMatchObject({ currentStock: 6, reservedStock: 6, availableStock: 0 });

    // Shipping 2 (on a delivery note, B3.5b) uses up 2 of the hold.
    const note = ok<{ id: string }>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: first.id, items: [{ salesOrderItemId: first.items[0].id, quantity: 2 }] }));
    ok(await api.post(`/api/v1/delivery-notes/${note.id}/post`));
    expect(await stock(ctx)).toMatchObject({ currentStock: 4, reservedStock: 4, availableStock: 0 });
    // Part-shipped: cancel is refused, closing short releases the rest.
    expect((await api.post(`/api/v1/sales-orders/${first.id}/cancel`)).status).toBe(400);
    const closed = ok<Order>(await api.post(`/api/v1/sales-orders/${first.id}/close`));
    expect(closed.status).toBe('CLOSED');
    expect(closed.stockReservations).toEqual([expect.objectContaining({ quantity: '0', status: 'RELEASED', releaseReason: 'CLOSED' })]);
    expect(await stock(ctx)).toMatchObject({ currentStock: 4, reservedStock: 0, availableStock: 4 });

    // A confirmed order with nothing shipped cancels and releases; closing it short is refused.
    const third = await order(ctx, 3);
    ok(await api.post(`/api/v1/sales-orders/${third.id}/confirm`));
    expect((await stock(ctx)).reservedStock).toBe(3);
    expect((await api.post(`/api/v1/sales-orders/${third.id}/close`)).status).toBe(400);
    expect(ok<Order>(await api.post(`/api/v1/sales-orders/${third.id}/cancel`)).status).toBe('CANCELLED');
    expect((await stock(ctx)).reservedStock).toBe(0);
  });

  it('lets exactly as many orders as there is stock reserve it when they confirm at once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await turnOnDispatch(ctx);
    const base = (await stock(ctx)).currentStock;
    await receive(ctx, 5 - base > 0 ? 5 - base : 0);
    const free = (await stock(ctx)).availableStock;
    const orders = [];
    for (let i = 0; i < 20; i++) orders.push(await order(ctx, 1));
    const results = await Promise.all(orders.map((o) => api.post(`/api/v1/sales-orders/${o.id}/confirm`)));
    // The test app's connection pool can run out under 20 requests at once ("Unable to start a transaction"):
    // those never reached the reservation, so they're tried again one by one.
    for (let i = 0; i < results.length; i++) {
      if (results[i].status >= 500) results[i] = await api.post(`/api/v1/sales-orders/${orders[i].id}/confirm`);
    }
    const won = results.filter((r) => r.status < 300).length;
    expect(won).toBe(free);
    expect(results.every((r) => r.status < 300 || [400, 409].includes(r.status))).toBe(true);
    const after = await stock(ctx);
    expect(after.reservedStock).toBe(free);
    expect(after.availableStock).toBe(0);
    const held = await TenantContext.runWithSystemAccess(() => prisma.stockReservation.count({ where: { shopId: ctx.shopId, productId: ctx.productId, status: 'OPEN' } }));
    expect(held).toBe(free);
  });

  it('changes nothing with the module off', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const big = await order(ctx, 999);
    expect(ok<Order>(await api.post(`/api/v1/sales-orders/${big.id}/confirm`)).status).toBe('CONFIRMED');
    expect(await stock(ctx)).toMatchObject({ reservedStock: 0 });
    // Cancelling and closing work without the module too.
    expect(ok<Order>(await api.post(`/api/v1/sales-orders/${big.id}/cancel`)).status).toBe('CANCELLED');
    const rows = await prisma.$queryRaw<{ protected: boolean }[]>`SELECT (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname = 'stock_reservations'`;
    expect(rows).toEqual([{ protected: true }]);
  });
});
