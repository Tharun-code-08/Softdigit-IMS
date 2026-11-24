import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Order = { id: string; status: string; fulfillmentStatus: string; items: { id: string; shippedQty: string }[]; deliveryNotes?: { id: string; status: string }[] };
type Note = { id: string; dnNumber: string; status: string; items: { id: string; quantity: string; salesOrderItemId: string }[] };
type Listed = { id: string; currentStock: number; reservedStock: number };

/** B3.5b: delivery notes ship a confirmed order, in part or in full, exactly once (dispatch module). */
describe('Delivery notes (e2e)', () => {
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
  const setUp = async (dispatch: boolean) => {
    const ctx = await seedWorkflowMasterData(app);
    if (dispatch) {
      await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'dispatch', enabled: true, actorId: ctx.user.id });
      await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    }
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'DN Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 10 })] })).id;
    ok(await api.post(`/api/v1/goods-receipts/${gr}/post`));
    return { ctx, api };
  };
  const confirmedOrder = async (ctx: WorkflowContext, quantity: number) => {
    const api = authed(app, ctx.token);
    const so = ok<Order>(await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity, uom: 'PCS', unitPrice: 50, taxRate: 0 }] }));
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`));
    return so;
  };
  const stock = async (ctx: WorkflowContext) => ok<Listed[]>(await authed(app, ctx.token).get(`/api/v1/products?shop_id=${ctx.shopId}&limit=50`)).find((p) => p.id === ctx.productId)!;
  const ledgerRows = (ctx: WorkflowContext, noteId: string) =>
    TenantContext.runWithSystemAccess(() => prisma.stockLedger.count({ where: { shopId: ctx.shopId, productId: ctx.productId, idempotencyKey: { startsWith: `dn-post:${noteId}:` } } }));

  it('delivers part of an order, then the rest, each exactly once', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api } = await setUp(true);
    const so = await confirmedOrder(ctx, 6);
    const before = await stock(ctx);
    expect(before.reservedStock).toBe(6);

    // With Dispatch on, goods leave on a delivery note, not by fulfilling the order directly.
    const direct = await api.post(`/api/v1/sales-orders/${so.id}/items/${so.items[0].id}/fulfill`).send({ quantity: 1 });
    expect(direct.status).toBe(400);
    expect(JSON.stringify(direct.body)).toMatch(/delivery note/);

    // Made from the order: everything still to ship. Changed to 4 (a partial delivery), then posted.
    const draft = ok<Note>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id }));
    expect(draft.dnNumber).toMatch(/DLV/);
    expect(draft.items.map((i) => Number(i.quantity))).toEqual([6]);
    expect((await api.patch(`/api/v1/delivery-notes/${draft.id}`).send({ items: [{ salesOrderItemId: so.items[0].id, quantity: 7 }] })).status).toBe(400);
    ok(await api.patch(`/api/v1/delivery-notes/${draft.id}`).send({ items: [{ salesOrderItemId: so.items[0].id, quantity: 4 }] }));
    // Posted twice at once: ships once.
    const posts = await Promise.all([api.post(`/api/v1/delivery-notes/${draft.id}/post`), api.post(`/api/v1/delivery-notes/${draft.id}/post`)]);
    expect(posts.map((r) => r.status).every((s) => s < 300)).toBe(true);
    expect(ok<Note>(await api.post(`/api/v1/delivery-notes/${draft.id}/post`)).status).toBe('POSTED');
    expect(await ledgerRows(ctx, draft.id)).toBe(1);
    expect(await stock(ctx)).toMatchObject({ currentStock: before.currentStock - 4, reservedStock: 2 });
    const partial = ok<Order>(await api.get(`/api/v1/sales-orders/${so.id}`));
    expect(partial).toMatchObject({ status: 'CONFIRMED', fulfillmentStatus: 'PARTIAL', items: [{ shippedQty: '4' }] });
    expect(partial.deliveryNotes?.map((n) => n.id)).toEqual([draft.id]);
    // A posted note can't be cancelled or changed.
    expect((await api.post(`/api/v1/delivery-notes/${draft.id}/cancel`)).status).toBe(400);
    expect((await api.patch(`/api/v1/delivery-notes/${draft.id}`).send({ items: [{ salesOrderItemId: so.items[0].id, quantity: 1 }] })).status).toBe(400);

    // Two drafts for the remaining 2: the first to post ships them; the other can't ship them again.
    const second = ok<Note>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id }));
    const third = ok<Note>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id }));
    expect(second.items.map((i) => Number(i.quantity))).toEqual([2]);
    ok(await api.post(`/api/v1/delivery-notes/${second.id}/post`));
    expect(ok<Order>(await api.get(`/api/v1/sales-orders/${so.id}`))).toMatchObject({ status: 'FULFILLED', fulfillmentStatus: 'FULL' });
    expect(await stock(ctx)).toMatchObject({ currentStock: before.currentStock - 6, reservedStock: 0 });
    expect((await api.post(`/api/v1/delivery-notes/${third.id}/post`)).status).toBe(400);
    expect(ok<Note>(await api.post(`/api/v1/delivery-notes/${third.id}/cancel`)).status).toBe('CANCELLED');
    expect(ok<Note>(await api.get(`/api/v1/delivery-notes/${third.id}`)).status).toBe('CANCELLED');
    // Nothing left to deliver.
    expect((await api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id })).status).toBe(400);
    expect(ok<Note[]>(await api.get(`/api/v1/delivery-notes?sales_order_id=${so.id}&status=POSTED`)).map((n) => n.id).sort()).toEqual([draft.id, second.id].sort());
  });

  it('is not there with the module off, where orders ship as before', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api } = await setUp(false);
    const so = await confirmedOrder(ctx, 2);
    expect([403, 404]).toContain((await api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id })).status);
    ok(await api.post(`/api/v1/sales-orders/${so.id}/items/${so.items[0].id}/fulfill`).send({ quantity: 2 }));
    expect(ok<Order>(await api.get(`/api/v1/sales-orders/${so.id}`)).status).toBe('FULFILLED');
  });

  it("keeps each company's notes to itself, with forced row-level security", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await setUp(true);
    const b = await setUp(true);
    const so = await confirmedOrder(a.ctx, 1);
    const note = ok<Note>(await a.api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id }));
    expect((await b.api.get(`/api/v1/delivery-notes/${note.id}`)).status).toBe(404);
    expect((await b.api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id })).status).toBe(404);
    const rows = await prisma.$queryRaw<{ protected: boolean }[]>`SELECT (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname IN ('delivery_notes', 'delivery_note_items')`;
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.protected)).toBe(true);
  });
});
