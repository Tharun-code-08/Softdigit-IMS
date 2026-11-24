import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { ReservationExpiryProcessor } from '../src/modules/dispatch/reservation-expiry.jobs';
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

  it('invoices each delivered note once, and counts what was delivered in the sales report (B3.5c)', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api } = await setUp(true);
    type Invoice = { id: string; totalValue: string; salesOrderId: string; deliveryNoteId: string | null; items: { quantity: string; unitPrice: string; productId: string }[] };
    const invoice = (body: object) => api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, ...body });
    const so = await confirmedOrder(ctx, 6);
    const first = ok<Note>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id, items: [{ salesOrderItemId: so.items[0].id, quantity: 4 }] }));
    ok(await api.post(`/api/v1/delivery-notes/${first.id}/post`));
    const second = ok<Note>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: so.id }));

    // A note is invoiced once it's delivered; the order as a whole isn't, once it's delivered on notes.
    expect((await invoice({ deliveryNoteId: second.id })).status).toBe(400);
    const whole = await invoice({ salesOrderId: so.id });
    expect(whole.status).toBe(409);
    expect(JSON.stringify(whole.body)).toMatch(/invoice each delivered note/);

    // The first note's invoice: its 4 at the order's price.
    const one = ok<Invoice>(await invoice({ deliveryNoteId: first.id }));
    expect(one).toMatchObject({ salesOrderId: so.id, deliveryNoteId: first.id, totalValue: '200' });
    expect(one.items.map((i) => [Number(i.quantity), Number(i.unitPrice), i.productId])).toEqual([[4, 50, ctx.productId]]);
    expect((await invoice({ deliveryNoteId: first.id })).status).toBe(409);

    ok(await api.post(`/api/v1/delivery-notes/${second.id}/post`));
    const two = ok<Invoice>(await invoice({ deliveryNoteId: second.id }));
    expect(two.totalValue).toBe('100');
    const listed = ok<Note & { invoices: { id: string }[] }>(await api.get(`/api/v1/delivery-notes/${second.id}`));
    expect(listed.invoices.map((i) => i.id)).toEqual([two.id]);

    // The sales report counts the 6 delivered (two invoices for one order), not the order twice.
    type Report = { data: { items: { units_sold: string; sales_value: string }[] } };
    const sales = ok<Report>(await api.get(`/api/v1/reports/enterprise?type=product-sales&shop_id=${ctx.shopId}`)).data;
    expect(sales.items.map((r) => [Number(r.units_sold), Number(r.sales_value)])).toEqual([[6, 300]]);

    // Voided, a note's invoice can be made again.
    ok(await api.post(`/api/v1/invoices/${one.id}/void`).send({ reason: 'Wrong date' }));
    expect(ok<Invoice>(await invoice({ deliveryNoteId: first.id })).totalValue).toBe('200');

    // An order invoiced as a whole before any delivery: its notes aren't invoiced again.
    const other = await confirmedOrder(ctx, 2);
    ok(await invoice({ salesOrderId: other.id }));
    const late = ok<Note>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: other.id }));
    ok(await api.post(`/api/v1/delivery-notes/${late.id}/post`));
    const again = await invoice({ deliveryNoteId: late.id });
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toMatch(/invoiced as a whole/);
  });

  it('picks notes by storage location, makes a delivery challan e-way bill, and expires old reservations (B3.5d)', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api } = await setUp(true);
    const a = await confirmedOrder(ctx, 2);
    const b = await confirmedOrder(ctx, 3);
    const noteA = ok<Note>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: a.id }));
    const noteB = ok<Note>(await api.post('/api/v1/delivery-notes').send({ salesOrderId: b.id }));

    // Pick list: both notes, the product's 5 added up under its storage location.
    type Pick = { notes: { dnNumber: string }[]; locations: { location: { id: string } | null; lines: { productId: string; quantity: string; notes: string[] }[] }[] };
    const pick = ok<Pick>(await api.get(`/api/v1/delivery-notes/pick-list?ids=${noteA.id},${noteB.id}`));
    expect(pick.notes.map((n) => n.dnNumber).sort()).toEqual([noteA.dnNumber, noteB.dnNumber].sort());
    expect(pick.locations).toHaveLength(1);
    expect(pick.locations[0].location?.id).toBe(ctx.storageLocationId);
    expect(pick.locations[0].lines).toEqual([expect.objectContaining({ productId: ctx.productId, quantity: '5', notes: [noteA.dnNumber, noteB.dnNumber].sort() })]);
    expect((await api.get('/api/v1/delivery-notes/pick-list?ids=not-a-uuid')).status).toBe(400);

    // E-way bill from a note: a delivery challan, once.
    type Eway = { documentType: string; documentNumber: string; deliveryNoteId: string; totalValue: string; items: { quantity: string }[] };
    const eway = ok<Eway>(await api.post('/api/v1/eway-bills/from-delivery-note').send({ deliveryNoteId: noteA.id, vehicleNumber: 'TN01AB1234', distanceKm: 12 }));
    expect(eway).toMatchObject({ documentType: 'DELIVERY_CHALLAN', documentNumber: noteA.dnNumber, deliveryNoteId: noteA.id });
    expect(Number(eway.totalValue)).toBe(100);
    expect(eway.items.map((i) => Number(i.quantity))).toEqual([2]);
    expect((await api.post('/api/v1/eway-bills/from-delivery-note').send({ deliveryNoteId: noteA.id })).status).toBe(400);
    expect(ok<Note & { ewayBills: { id: string }[] }>(await api.get(`/api/v1/delivery-notes/${noteA.id}`)).ewayBills).toHaveLength(1);

    // Reservation expiry: off until set; set to 2 days, the nightly run three days on releases them (orders stay confirmed).
    const processor = app.get(ReservationExpiryProcessor);
    const later = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    await processor.runAll(later);
    expect((await stock(ctx)).reservedStock).toBe(5);
    ok(await api.put('/api/v1/company-settings/RESERVATION_EXPIRY_DAYS').send({ value: '2' }));
    await processor.runAll(new Date());
    expect((await stock(ctx)).reservedStock).toBe(5);
    await processor.runAll(later);
    expect((await stock(ctx)).reservedStock).toBe(0);
    const expired = ok<Order & { stockReservations: { status: string; releaseReason: string }[] }>(await api.get(`/api/v1/sales-orders/${a.id}`));
    expect(expired.status).toBe('CONFIRMED');
    expect(expired.stockReservations).toEqual([expect.objectContaining({ status: 'RELEASED', releaseReason: 'EXPIRED' })]);
    // Still deliverable from free stock.
    ok(await api.post(`/api/v1/delivery-notes/${noteA.id}/post`));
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
