import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type SoLine = { id: string; quantity: string; uom: string; unitPrice: string; lineValue: string; entryUom: string | null; entryFactor: string | null; entryQuantity: string | null; entryRate: string | null };
type So = { id: string; totalValue: string; subtotalBeforeTax: string; items: SoLine[] };

/** B3.1c: sales order lines entered in another unit of the product, kept in its stock unit. */
describe('Selling in units (e2e)', () => {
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

  async function setup(): Promise<WorkflowContext> {
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'Stock', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 30, purchaseRate: 5 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const { units } = ok<{ units: { id: string; code: string }[] }>(await api.post('/api/v1/uoms/standard'));
    ok(await api.put(`/api/v1/products/${ctx.productId}/units`).send({ units: [{ uomId: units.find((u) => u.code === 'BOX')!.id, factor: 12, isSalesDefault: true }] }));
    return ctx;
  }

  const line = (ctx: WorkflowContext, quantity: number, uom: string | undefined, unitPrice: number) => ({ productId: ctx.productId, quantity, ...(uom ? { uom } : {}), unitPrice, cgstRate: 9, sgstRate: 9 });

  it('sells 1 BOX at 100 as 12 PCS, worth 100 plus GST, ships pieces, and invoices it exactly', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await setup();
    const api = authed(app, ctx.token);
    const so = ok<So>(await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [line(ctx, 1, 'BOX', 100), line(ctx, 2, 'PCS', 10)] }));
    expect(so.items.map((i) => [i.quantity, i.unitPrice, i.lineValue, i.entryUom, i.entryQuantity, i.entryRate])).toEqual([
      ['12', '8.33', '118', 'BOX', '1', '100'],
      ['2', '10', '23.6', null, null, null],
    ]);
    // 100 + 20 before tax (not 99.96 + 20), 18% GST on top.
    expect(so).toMatchObject({ subtotalBeforeTax: '120', totalValue: '141.6' });

    expect((await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [line(ctx, 1, 'CTN', 1)] })).status).toBe(400);
    // No unit is the stock unit, as before.
    const plain = ok<So>(await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [line(ctx, 3, undefined, 10)] }));
    expect(plain.items[0]).toMatchObject({ quantity: '3', entryUom: null });

    // Shipping is in pieces.
    ok(await api.post(`/api/v1/sales-orders/${so.id}/confirm`));
    ok(await api.post(`/api/v1/sales-orders/${so.id}/items/${so.items[0].id}/fulfill`).send({ quantity: 12 }));
    const summary = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } }));
    expect(summary?.currentStock.toString()).toBe('18');

    // The invoice keeps the box and the order's amounts.
    const invoice = ok<{ id: string; totalValue: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, salesOrderId: so.id, invoiceDate: todayDateString() }));
    expect(invoice.totalValue).toBe('141.6');
    const items = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () =>
      await prisma.invoiceItem.findMany({ where: { invoiceId: invoice.id }, orderBy: { lineNo: 'asc' }, select: { quantity: true, taxableValue: true, lineValue: true, entryUom: true, entryQuantity: true, entryRate: true } }),
    );
    expect(items.map((i) => [i.quantity.toString(), i.taxableValue.toString(), i.lineValue.toString(), i.entryUom, i.entryQuantity?.toString() ?? null, i.entryRate?.toString() ?? null])).toEqual([
      ['12', '100', '118', 'BOX', '1', '100'],
      ['2', '20', '23.6', null, null, null],
    ]);
  });

  it('keeps a draft order’s lines as entered when it is edited without them', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await setup();
    const api = authed(app, ctx.token);
    const so = ok<So>(await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [line(ctx, 2, 'BOX', 600)] }));
    const edited = ok<So>(await api.patch(`/api/v1/sales-orders/${so.id}`).send({ remarks: 'Call before delivery' }));
    expect(edited.items[0]).toMatchObject({ quantity: '24', unitPrice: '50', entryUom: 'BOX', entryQuantity: '2', entryRate: '600' });
    expect(edited.totalValue).toBe(so.totalValue);
  });

  it('invoices directly in boxes, priced or not, and converts a quotation in boxes into an order as entered (B3.1c-2)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await setup();
    const api = authed(app, ctx.token);
    type InvoiceLine = { quantity: string; unitPrice: string; taxableValue: string; entryUom: string | null; entryQuantity: string | null; entryRate: string | null };
    const invoice = ok<{ id: string; totalValue: string; items: InvoiceLine[] }>(
      await api.post('/api/v1/invoices').send({
        shopId: ctx.shopId,
        customerId: ctx.customerId,
        invoiceDate: todayDateString(),
        items: [
          { productId: ctx.productId, quantity: 1, uom: 'BOX', unitPrice: 100, gstRate: 18 },
          // No rate: the product's price a piece (19.99), 12 to the box.
          { productId: ctx.productId, quantity: 1, uom: 'BOX', gstRate: 0 },
        ],
      }),
    );
    expect(invoice.items.map((i) => [i.quantity, i.taxableValue, i.entryUom, i.entryQuantity, i.entryRate])).toEqual([
      ['12', '100', 'BOX', '1', '100'],
      ['12', '239.88', 'BOX', '1', '239.88'],
    ]);
    expect(invoice.totalValue).toBe('357.88');
    expect((await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: todayDateString(), items: [{ productId: ctx.productId, quantity: 1, uom: 'CTN', unitPrice: 1 }] })).status).toBe(400);
    // Credit notes stay in the stock unit.
    const credit = await api.post('/api/v1/credit-notes').send({ shopId: ctx.shopId, customerId: ctx.customerId, reason: 'Damaged', items: [{ productId: ctx.productId, quantity: 1, uom: 'BOX', unitPrice: 100, gstRate: 18 }] });
    expect(credit.status).toBe(400);
    expect(JSON.stringify(credit.body)).toContain("credit it in the product's stock unit");

    type QuoteLine = { quantity: string; unitPrice: string; lineValue: string; entryUom: string | null; entryQuantity: string | null; entryRate: string | null };
    const quote = ok<{ id: string; totalValue: string; items: QuoteLine[] }>(await api.post('/api/v1/sales-quotations').send({ customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 1, uom: 'BOX', unitPrice: 100 }] }));
    expect(quote.items[0]).toMatchObject({ quantity: '12', unitPrice: '8.33', lineValue: '100', entryUom: 'BOX', entryQuantity: '1', entryRate: '100' });
    await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.salesQuotationHeader.update({ where: { id: quote.id }, data: { status: 'SENT' } }));
    const converted = ok<{ salesOrderId: string }>(await api.post(`/api/v1/sales-quotations/${quote.id}/convert-to-sales-order`));
    const order = ok<So>(await api.get(`/api/v1/sales-orders/${converted.salesOrderId}`));
    expect(order.items[0]).toMatchObject({ quantity: '12', lineValue: '100', entryUom: 'BOX', entryQuantity: '1', entryRate: '100' });
  });

  it("prices a box from the list's box rate exactly, on an order and at the till (B3.1c-3)", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await setup();
    const api = authed(app, ctx.token);
    await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.product.update({ where: { id: ctx.productId }, data: { gstRate: 0, hsnCode: null } }));
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'pricing', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    // The default list: 160 a piece, but 1,900 a box of 12 (158.33… a piece).
    const list = ok<{ id: string }>(await api.post('/api/v1/pricing/price-lists').send({ name: 'Retail', isDefault: true }));
    ok(await api.post(`/api/v1/pricing/price-lists/${list.id}/items`).send({ productId: ctx.productId, rate: 160 }));
    ok(await api.post(`/api/v1/pricing/price-lists/${list.id}/items`).send({ productId: ctx.productId, rate: 1900, uom: 'BOX' }));

    const resolved = ok<{ lines: { rate: number; entryRate?: number }[] }>(await api.post('/api/v1/pricing/resolve').send({ shopId: ctx.shopId, lines: [{ productId: ctx.productId, quantity: 12, entryUom: 'BOX', factor: 12 }, { productId: ctx.productId, quantity: 1 }] }));
    expect(resolved.lines).toEqual([expect.objectContaining({ rate: 158.33, entryRate: 1900 }), expect.objectContaining({ rate: 160 })]);

    // An order at the box rate is on its suggestion, worth exactly 1,900.
    const so = ok<{ totalValue: string; items: (SoLine & { suggestedRate: string; rateManual: boolean })[] }>(
      await api.post('/api/v1/sales-orders').send({ shopId: ctx.shopId, orderDate: todayDateString(), customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 1, uom: 'BOX', unitPrice: 1900 }] }),
    );
    expect(so.items[0]).toMatchObject({ quantity: '12', suggestedRate: '158.33', rateManual: false, entryRate: '1900' });
    expect(so.totalValue).toBe('1900');

    // The till sells a box at the box rate: 1,900, 12 pieces out of stock.
    const sale = (amount: number) => api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, lines: [{ productId: ctx.productId, quantity: 1, uom: 'BOX' }], payments: [{ method: 'CASH', amount }] });
    expect(JSON.stringify((await sale(1899.96)).body)).toContain('invoice total (1900)');
    const done = ok<{ invoice: { totalValue: string; salesOrderId: string } }>(await sale(1900));
    expect(done.invoice.totalValue).toBe('1900');
    const items = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () =>
      await prisma.salesOrderItem.findMany({ where: { soHeaderId: done.invoice.salesOrderId }, select: { quantity: true, entryUom: true, entryQuantity: true, entryRate: true } }),
    );
    expect(items.map((i) => [i.quantity.toString(), i.entryUom, i.entryQuantity?.toString(), i.entryRate?.toString()])).toEqual([['12', 'BOX', '1', '1900']]);
    const summary = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.stockSummary.findUnique({ where: { shopId_productId: { shopId: ctx.shopId, productId: ctx.productId } } }));
    expect(summary?.currentStock.toString()).toBe('18');
  });
});
