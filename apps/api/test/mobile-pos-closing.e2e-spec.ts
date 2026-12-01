import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Line = { productId: string; quantity: string; unitPrice: string; discountAmount: string; taxableValue: string; cgstAmount: string; sgstAmount: string; igstAmount: string; cessAmount: string; lineValue: string; needsSerials: boolean };
type SalePreview = {
  shiftRequired: boolean;
  customer: { id: string; customerName: string };
  lines: Line[];
  totals: { totalValue: string; taxableValue: string; totalCgst: string; totalSgst: string; totalIgst: string };
  shortfalls: { productCode: string; needed: string; available: string }[];
};
type Sale = { invoice: { id: string; totalValue: string; salesOrder: { items: { lineValue: string; unitPrice: string; discountAmount: string }[] } } };
type Closing = { id: string; shopId: string; status: string; openingCash: string; cashSales: string; expectedCash: string; actualCash: string | null; variance: string };

const num = (v: string | number | null | undefined) => Number(v ?? 0).toFixed(2);

/**
 * Mobile 3.1, A15: the phone's till takes the total from the server (POST pos/sales/preview, worked out by the same
 * code as the sale, saving nothing), and the store closing shows the expected cash before the count and can be
 * started for any of the person's shops.
 */
describe('Phone till preview and store closing (e2e)', () => {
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

  async function stockUp(ctx: WorkflowContext, quantity: number) {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'Till supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 5 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
  }

  /** A SALES person of the company's shop (no shop:write: sells nothing at the till). */
  async function seller(ctx: WorkflowContext) {
    const email = `${uniqueCode('till').toLowerCase()}@e2e.local`;
    await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
      await prisma.user.create({ data: { name: 'Seller', email, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    return authed(app, (await login(app, email, 'E2eUser@123')).accessToken);
  }

  it('previews a till sale exactly as it is completed, writes nothing, and tells shift and stock problems first', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await stockUp(ctx, 3);
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { gstRate: 18, sellingPrice: 100 } }));
    const till = ok<{ id: string }>(await api.post('/api/v1/pos/profiles').send({ name: 'Counter 1', shopId: ctx.shopId, paymentMethods: ['CASH', 'UPI'], requiresShift: true }));
    const body = { shopId: ctx.shopId, posProfileId: till.id, lines: [{ productId: ctx.productId, quantity: 2, discountAmount: 10 }] };
    const counts = () => asSystem(async () => ({
      invoices: await prisma.invoiceHeader.count({ where: { shopId: ctx.shopId } }),
      walkIn: await prisma.customer.count({ where: { shopId: ctx.shopId, customerCode: 'WALK-IN' } }),
    }));
    const before = await counts();

    // No shift open on a till that needs one: told before taking money. The walk-in customer is not made.
    const noShift = ok<SalePreview>(await api.post('/api/v1/pos/sales/preview').send(body));
    expect(noShift.shiftRequired).toBe(true);
    expect(noShift.customer.customerName).toBe('Walk-in customer');
    expect(await counts()).toEqual(before);

    ok(await api.post('/api/v1/pos/shifts').send({ shopId: ctx.shopId, posProfileId: till.id, openingCash: 500 }));
    const preview = ok<SalePreview>(await api.post('/api/v1/pos/sales/preview').send(body));
    expect(preview.shiftRequired).toBe(false);
    expect(preview.shortfalls).toEqual([]);
    expect(preview.lines[0].needsSerials).toBe(false);
    // The rate as a percentage, as invoice previews give it (not the stored fraction, 0.18).
    expect(Number((preview.lines[0] as { gstRate?: number }).gstRate)).toBe(18);
    // 2 × 100 − 10 = 190 before GST, 18% on it.
    expect(num(preview.totals.taxableValue)).toBe('190.00');
    expect(num(preview.totals.totalValue)).toBe('224.20');

    // The sale takes exactly the previewed total, and its lines are the previewed ones.
    const sale = ok<Sale>(await api.post('/api/v1/pos/sales').set('X-Idempotency-Key', uniqueCode('sale')).send({ ...body, payments: [{ method: 'CASH', amount: Number(preview.totals.totalValue) }] }));
    expect(num(sale.invoice.totalValue)).toBe(num(preview.totals.totalValue));
    expect(sale.invoice.salesOrder.items.map((i) => num(i.lineValue))).toEqual(preview.lines.map((l) => num(l.lineValue)));

    // More than is in stock: listed as a shortfall; the sale itself is refused.
    const short = ok<SalePreview>(await api.post('/api/v1/pos/sales/preview').send({ ...body, lines: [{ productId: ctx.productId, quantity: 5 }] }));
    expect(short.shortfalls).toEqual([expect.objectContaining({ needed: '5', available: '1' })]);
    expect((await api.post('/api/v1/pos/sales').send({ ...body, lines: [{ productId: ctx.productId, quantity: 5 }], payments: [{ method: 'CASH', amount: Number(short.totals.totalValue) }] })).status).toBe(400);

    // Someone who cannot sell cannot preview.
    expect((await (await seller(ctx)).post('/api/v1/pos/sales/preview').send(body)).status).toBe(403);
  });

  it('starts a store day for a shop given, shows the expected cash before the count, and keeps it on submit', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await stockUp(ctx, 5);
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { gstRate: 0, sellingPrice: 50 } }));

    // A cash sale and a UPI sale at a shop without till profiles (no shift needed).
    const sell = (method: string) => api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method, amount: 50 }] });
    ok(await sell('CASH'));
    ok(await sell('UPI'));

    const closing = ok<Closing>(await api.post('/api/v1/store-closings').send({ shopId: ctx.shopId, openingCash: 100 }));
    expect(closing).toMatchObject({ shopId: ctx.shopId, status: 'DRAFT' });
    // Before the count: 100 opening + 50 cash sales.
    const listed = ok<Closing[]>(await api.get('/api/v1/store-closings').query({ shop_id: ctx.shopId }));
    const draft = listed.find((c) => c.id === closing.id)!;
    expect([num(draft.cashSales), num(draft.expectedCash)]).toEqual(['50.00', '150.00']);

    // Counted 145: a reason is needed; with one, the stored figures are the ones shown.
    expect((await api.post(`/api/v1/store-closings/${closing.id}/submit`).send({ actualCash: 145 })).status).toBe(400);
    const submitted = ok<Closing>(await api.post(`/api/v1/store-closings/${closing.id}/submit`).send({ actualCash: 145, varianceReason: 'Short by a fifty' }));
    expect(submitted.status).toBe('PENDING_APPROVAL');
    expect([num(submitted.expectedCash), num(submitted.actualCash), num(submitted.variance)]).toEqual(['150.00', '145.00', '-5.00']);
    // Once submitted the stored figures are listed, not worked out again.
    const after = ok<Closing[]>(await api.get('/api/v1/store-closings').query({ shop_id: ctx.shopId })).find((c) => c.id === closing.id)!;
    expect(num(after.expectedCash)).toBe('150.00');

    // A second shop of the company: the owner starts its day by naming it; a seller of the first shop cannot.
    const other = await asSystem(() =>
      prisma.shop.create({ data: { companyId: ctx.companyId, shopNumber: uniqueCode('S2').slice(0, 20), shopName: 'Second shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `${uniqueCode('s2').toLowerCase()}@e2e.local` } }),
    );
    expect(ok<Closing>(await api.post('/api/v1/store-closings').send({ shopId: other.id })).shopId).toBe(other.id);
    const shopClerk = await seller(ctx);
    expect((await shopClerk.post('/api/v1/store-closings').send({ shopId: other.id })).status).toBe(403);
  });
});
