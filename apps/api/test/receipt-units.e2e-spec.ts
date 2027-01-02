import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type GrLine = { quantity: string; uom: string; purchaseRate: string; lineValue: string; entryUom: string | null; entryFactor: string | null; entryQuantity: string | null; entryRate: string | null };
type Gr = { id: string; items: GrLine[] };

/** B3.1b: goods receipt lines entered in another unit of the product, kept in its stock unit. */
describe('Receiving in units (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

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

  /** The fixture product (kept in pieces) also comes in boxes of 12. */
  const boxesOf12 = (ctx: WorkflowContext) => boxesOf(ctx, 12);
  async function boxesOf(ctx: WorkflowContext, factor: number) {
    const api = authed(app, ctx.token);
    const { units } = ok<{ units: { id: string; code: string }[] }>(await api.post('/api/v1/uoms/standard'));
    ok(await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [{ uomId: units.find((u) => u.code === 'BOX')!.id, factor, isPurchaseDefault: true }] }));
  }

  const asCompany = <T>(ctx: WorkflowContext, fn: () => Promise<T>) => TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  it('receives 2 BOX at 600 as 24 PCS worth 1,200, and refuses a unit the product does not come in', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await boxesOf12(ctx);
    const receive = (lines: ReturnType<typeof grLineItem>[]) => api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'Box supplier', items: lines });
    const line = (quantity: number, purchaseRate: number, uom: string) => grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate, uom });

    const gr = ok<Gr>(await receive([line(2, 600, 'box'), line(1, 100, 'BOX'), line(3, 40, 'PCS')]));
    expect(gr.items.map((i) => [i.quantity, i.purchaseRate, i.lineValue, i.entryUom, i.entryQuantity])).toEqual([
      ['24', '50', '1200', 'BOX', '2'],
      ['12', '8.33', '100', 'BOX', '1'],
      ['3', '40', '120', null, null],
    ]);
    expect(gr.items[0]).toMatchObject({ entryFactor: '12', entryRate: '600' });
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));

    // The stock ledger is in pieces, and worth what was paid (100 for the box at 8.33…, not 99.96).
    const ledger = await asCompany(ctx, () => prisma.stockLedger.findMany({ where: { shopId: ctx.shopId, productId: ctx.productId, transactionType: 'GOODS_RECEIPT' }, select: { inQty: true, value: true }, orderBy: { inQty: 'desc' } }));
    expect(ledger.map((l) => [l.inQty.toString(), l.value?.toString()])).toEqual([
      ['24', '1200'],
      ['12', '100'],
      ['3', '120'],
    ]);
    const summary = await asCompany(ctx, () => prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } }));
    expect(summary?.currentStock.toString()).toBe('39');

    const refused = await receive([line(1, 10, 'CTN')]);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('Line 1: this product comes in PCS, BOX, not CTN');
    expect((await receive([line(1.5, 10, 'BOX')])).status).toBe(400);
  });

  it('checks a receipt against its purchase order in pieces', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await boxesOf12(ctx);
    const po = ok<{ id: string }>(await api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, supplier: 'Box supplier', items: [{ productId: ctx.productId, orderQty: 24, rate: 50 }] }));
    ok(await api.post(`/api/v1/purchase-orders/${po.id}/confirm`));
    const receive = (quantity: number, uom: string) =>
      api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, purchaseOrderId: po.id, supplierName: 'Box supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 600, uom })] });
    // 3 boxes are 36 pieces, more than the 24 ordered; 2 boxes are exactly 24.
    expect((await receive(3, 'BOX')).status).toBe(400);
    const gr = ok<Gr>(await receive(2, 'BOX'));
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const detail = ok<{ lifecycleStatus: string }>(await api.get(`/api/v1/purchase-orders/${po.id}`));
    expect(detail.lifecycleStatus).toBe('FULLY_RECEIVED');
  });

  it('orders 2 BOX at 600 as 24 at 50 (B3.1b-2), shows the line as ordered, and receives it in boxes', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await boxesOf12(ctx);
    type PoLine = { orderQty: number; rate: number; lineValue: number; entryUom: string | null; entryFactor: number | null; entryQuantity: number | null; entryRate: number | null };
    const po = ok<{ id: string; totalValue: number; items: PoLine[] }>(
      await api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, supplier: 'Box supplier', items: [{ productId: ctx.productId, orderQty: 2, rate: 600, uom: 'BOX' }] }),
    );
    expect(po.items[0]).toMatchObject({ orderQty: 24, rate: 50, lineValue: 1200, entryUom: 'BOX', entryFactor: 12, entryQuantity: 2, entryRate: 600 });
    expect((await api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, supplier: 'Box supplier', items: [{ productId: ctx.productId, orderQty: 1, rate: 1, uom: 'CTN' }] })).status).toBe(400);
    // Without a unit, a line is in the stock unit, as before.
    const plain = ok<{ items: PoLine[] }>(await api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, supplier: 'Box supplier', items: [{ productId: ctx.productId, orderQty: 5, rate: 50 }] }));
    expect(plain.items[0]).toMatchObject({ orderQty: 5, rate: 50, entryUom: null });

    ok(await api.post(`/api/v1/purchase-orders/${po.id}/confirm`));
    const detail = ok<{ items: PoLine[]; receiptProgress?: { remainingQty: number }[] }>(await api.get(`/api/v1/purchase-orders/${po.id}`));
    expect(detail.items[0]).toMatchObject({ entryUom: 'BOX', entryQuantity: 2 });
    const gr = ok<Gr>(
      await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, purchaseOrderId: po.id, supplierName: 'Box supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 2, purchaseRate: 600, uom: 'BOX' })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    expect(ok<{ lifecycleStatus: string }>(await api.get(`/api/v1/purchase-orders/${po.id}`)).lifecycleStatus).toBe('FULLY_RECEIVED');
  });

  it('receives a box of an order with the size it was ordered in, also after the box of the product was changed', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await boxesOf12(ctx);
    const po = ok<{ id: string }>(await api.post('/api/v1/purchase-orders').send({ poDate: todayDateString(), shopId: ctx.shopId, supplier: 'Box supplier', items: [{ productId: ctx.productId, orderQty: 2, rate: 600, uom: 'BOX' }] }));
    ok(await api.post(`/api/v1/purchase-orders/${po.id}/confirm`));
    await boxesOf(ctx, 10);
    const receive = (more: object) => api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'Box supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 1, purchaseRate: 600, uom: 'BOX' })], ...more });
    const gr = ok<Gr>(await receive({ purchaseOrderId: po.id }));
    expect(gr.items[0]).toMatchObject({ quantity: '12', purchaseRate: '50', entryFactor: '12' });
    const changed = ok<Gr>(await api.patch(`/api/v1/goods-receipts/${gr.id}`).send({ items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 2, purchaseRate: 600, uom: 'BOX' })] }));
    expect(changed.items[0]).toMatchObject({ quantity: '24', entryFactor: '12' });
    // Without an order it is the box of today, and a draft of it keeps the size that it was saved with.
    const loose = ok<Gr>(await receive({}));
    expect(loose.items[0]).toMatchObject({ quantity: '10', entryFactor: '10' });
    expect(ok<Gr>(await receive({ purchaseOrderId: po.id, receiptSource: 'OUTSIDE' })).items[0]).toMatchObject({ quantity: '10', entryFactor: '10' });
    await boxesOf(ctx, 6);
    const same = grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 1, purchaseRate: 600, uom: 'BOX' });
    expect(ok<Gr>(await api.patch(`/api/v1/goods-receipts/${loose.id}`).send({ items: [{ ...same, batchNumber: 'B-7' }] })).items[0]).toMatchObject({ quantity: '10', entryFactor: '10' });
  });

  it('keeps receiving in the stock unit, or any unit of a product without other units, as before', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const gr = ok<Gr>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'Plain supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 5, purchaseRate: 4, uom: 'NOS' })],
      }),
    );
    expect(gr.items[0]).toMatchObject({ quantity: '5', uom: 'NOS', purchaseRate: '4', lineValue: '20', entryUom: null });
  });
});
