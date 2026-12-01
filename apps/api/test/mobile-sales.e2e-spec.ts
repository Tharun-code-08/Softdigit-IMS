import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Line = { productId: string; description: string | null; quantity: string; unitPrice: string; lineValue: string; gstRate?: string; taxableValue?: string };
type OrderPreview = { lines: Line[]; totals: { totalValue: string; taxableValue: string; totalCgst: string; totalSgst: string; totalIgst: string } };
type Order = { id: string; soNumber: string; status: string; totalValue: string; totalCgst: string; totalSgst: string; items: { lineValue: string; unitPrice: string }[] };
type QuotePreview = { lines: Line[]; totals: { totalValue: string } };
type Quote = { id: string; quoteNumber: string; totalValue: string; items: { lineValue: string }[] };
type Note = { id: string; dnNumber: string; status: string };

const num = (v: string | number | null | undefined) => Number(v ?? 0).toFixed(2);

/**
 * Mobile 3.2, A16: the phone shows the server's totals before saving a sales order or a quotation (previews worked
 * out by the same code as create), sales-order lines sent without GST take their product's, and quotations and
 * delivery notes are made once per idempotency key, even when the retry arrives while the first is running.
 */
describe('Phone sales orders, quotations and deliveries (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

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

  it('previews a sales order as saved, taking the product’s GST when the line sends none', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { gstRate: 18 } }));
    const body = { shopId: ctx.shopId, customerId: ctx.customerId, orderDate: todayDateString(), items: [{ productId: ctx.productId, quantity: 2, unitPrice: 100, discountAmount: 10 }] };

    const preview = ok<OrderPreview>(await api.post('/api/v1/sales-orders/preview').send(body));
    // No rate sent: the product's 18% (in-state CGST + SGST) on 190.
    expect(num(preview.totals.taxableValue)).toBe('190.00');
    expect(num(preview.totals.totalValue)).toBe('224.20');
    expect(preview.lines[0].description).toMatch(/E2E Widget/);
    // The rate as a percentage, as invoice previews give it (not the stored fraction, 0.18).
    expect(Number(preview.lines[0].gstRate)).toBe(18);
    expect(await asSystem(() => prisma.salesOrderHeader.count({ where: { customerId: ctx.customerId } }))).toBe(0);

    const key = uniqueCode('so');
    const order = ok<Order>(await api.post('/api/v1/sales-orders').set('X-Idempotency-Key', key).send(body));
    expect(num(order.totalValue)).toBe(num(preview.totals.totalValue));
    expect([num(order.totalCgst), num(order.totalSgst)]).toEqual([num(preview.totals.totalCgst), num(preview.totals.totalSgst)]);
    expect(order.items.map((i) => num(i.lineValue))).toEqual(preview.lines.map((l) => num(l.lineValue)));
    expect(ok<Order>(await api.post('/api/v1/sales-orders').set('X-Idempotency-Key', key).send(body)).id).toBe(order.id);

    // Rates the website sends are kept as sent.
    const sent = ok<OrderPreview>(await api.post('/api/v1/sales-orders/preview').send({ ...body, items: [{ ...body.items[0], cgstRate: 2.5, sgstRate: 2.5 }] }));
    expect(num(sent.totals.totalValue)).toBe('199.50');
    expect(Number(sent.lines[0].gstRate)).toBe(5);
  });

  it('previews a quotation as saved and makes one per key', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const body = { customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 3, unitPrice: 40 }] };

    const preview = ok<QuotePreview>(await api.post('/api/v1/sales-quotations/preview').send(body));
    expect(num(preview.totals.totalValue)).toBe('120.00');
    expect(await asSystem(() => prisma.salesQuotationHeader.count({ where: { customerId: ctx.customerId } }))).toBe(0);

    const key = uniqueCode('qt');
    const quote = ok<Quote>(await api.post('/api/v1/sales-quotations').set('X-Idempotency-Key', key).send(body));
    expect(num(quote.totalValue)).toBe(num(preview.totals.totalValue));
    expect(ok<Quote>(await api.post('/api/v1/sales-quotations').send({ ...body, idempotencyKey: key })).id).toBe(quote.id);
    const key2 = uniqueCode('qt');
    const twice = await Promise.all([1, 2].map(() => api.post('/api/v1/sales-quotations').set('X-Idempotency-Key', key2).send(body)));
    expect(ok<Quote>(twice[0]).id).toBe(ok<Quote>(twice[1]).id);
    expect(await asSystem(() => prisma.salesQuotationHeader.count({ where: { customerId: ctx.customerId } }))).toBe(2);
    expect((await api.post('/api/v1/sales-quotations').set('X-Idempotency-Key', key).send({ ...body, remarks: 'other' })).status).toBe(409);
  });

  it('makes one delivery note per key, and one invoice per key from the delivered note', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'dispatch', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'DN Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 10 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const order = ok<Order>(await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 4, unitPrice: 50 }] }));
    ok(await api.post(`/api/v1/sales-orders/${order.id}/confirm`));
    const lines = ok<{ items: { id: string }[] }>(await api.get(`/api/v1/sales-orders/${order.id}`)).items;
    const body = { salesOrderId: order.id, items: [{ salesOrderItemId: lines[0].id, quantity: 3 }] };

    const key = uniqueCode('dn');
    const twice = await Promise.all([1, 2].map(() => api.post('/api/v1/delivery-notes').set('X-Idempotency-Key', key).send(body)));
    const note = ok<Note>(twice[0]);
    expect(ok<Note>(twice[1]).id).toBe(note.id);
    expect(await asSystem(() => prisma.deliveryNote.count({ where: { salesOrderId: order.id } }))).toBe(1);
    expect((await api.post('/api/v1/delivery-notes').set('X-Idempotency-Key', key).send({ ...body, notes: 'other' })).status).toBe(409);

    // Picked and posted, then invoiced once from the phone (the invoice key added in A14).
    expect(ok<Note>(await api.post(`/api/v1/delivery-notes/${note.id}/post`)).status).toBe('POSTED');
    const invoiceKey = uniqueCode('inv');
    const invoiceBody = { shopId: ctx.shopId, customerId: ctx.customerId, deliveryNoteId: note.id };
    const invoice = ok<{ id: string; totalValue: string }>(await api.post('/api/v1/invoices').set('X-Idempotency-Key', invoiceKey).send(invoiceBody));
    expect(num(invoice.totalValue)).toBe('150.00');
    expect(ok<{ id: string }>(await api.post('/api/v1/invoices').set('X-Idempotency-Key', invoiceKey).send(invoiceBody)).id).toBe(invoice.id);
  });
});
