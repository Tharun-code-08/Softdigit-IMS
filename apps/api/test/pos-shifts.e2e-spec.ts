import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Shift = {
  id: string;
  status: 'OPEN' | 'CLOSED';
  posProfileId: string | null;
  businessDate: string;
  openingCash: string;
  salesCount: number;
  paymentTotals: Record<string, number>;
  cashSales: string;
  expectedCash: string;
  actualCash: string | null;
  variance: string;
  openedByName: string | null;
  closedByName: string | null;
};
type Sale = { invoice: { id: string; totalValue: string } };

/** B4b: till shifts: an opening float, the till's sales tagged to the open shift, and a counted close. */
describe('POS shifts (e2e)', () => {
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

  async function stockUp(ctx: WorkflowContext, quantity: number) {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: todayDateString(),
        shopId: ctx.shopId,
        supplierName: 'Shift supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 5 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
  }

  /** The total of one unit, as the server charges it (price and GST are server-derived). */
  async function unitTotal(ctx: WorkflowContext) {
    const product = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.product.findUniqueOrThrow({ where: { id: ctx.productId }, select: { sellingPrice: true, gstRate: true } }));
    return Math.round(Number(product.sellingPrice) * (1 + Number(product.gstRate) / 100) * 100) / 100;
  }

  it("needs an open shift on a till that asks for one, tags the till's sales to it, and counts the drawer at the close", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await stockUp(ctx, 20);
    const unit = await unitTotal(ctx);
    const till = ok<{ id: string }>(await api.post('/api/v1/pos/profiles').send({ name: 'Counter 1', shopId: ctx.shopId, paymentMethods: ['CASH', 'UPI'], requiresShift: true }));
    const sell = (method: string) => api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, posProfileId: till.id, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method, amount: unit }] });

    // No shift yet: the till refuses to sell.
    const refused = await sell('CASH');
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('Open a shift on the till “Counter 1”');

    const shift = ok<Shift>(await api.post('/api/v1/pos/shifts').send({ shopId: ctx.shopId, posProfileId: till.id, openingCash: 500 }));
    expect(shift).toMatchObject({ status: 'OPEN', posProfileId: till.id, openingCash: '500', salesCount: 0, openedByName: expect.any(String) });
    // One open shift per till.
    expect((await api.post('/api/v1/pos/shifts').send({ shopId: ctx.shopId, posProfileId: till.id, openingCash: 100 })).status).toBe(409);

    const cashSale = ok<Sale>(await sell('CASH'));
    ok<Sale>(await sell('UPI'));
    const tagged = await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.invoiceHeader.findUniqueOrThrow({ where: { id: cashSale.invoice.id }, select: { posShiftId: true } }));
    expect(tagged.posShiftId).toBe(shift.id);

    // The running totals while the shift is open.
    const [running] = ok<Shift[]>(await api.get('/api/v1/pos/shifts').query({ shopId: ctx.shopId, status: 'OPEN' }));
    expect(running.id).toBe(shift.id);
    expect(running.salesCount).toBe(2);
    expect(running.paymentTotals).toEqual({ CASH: unit, UPI: unit });
    expect(Number(running.expectedCash)).toBeCloseTo(500 + unit, 2);

    // The store day waits for the till's shift.
    const closingDate = shift.businessDate.slice(0, 10);
    const day = ok<{ id: string }>(await api.post('/api/v1/store-closings').send({ closingDate, openingCash: 500 }));
    const early = await api.post(`/api/v1/store-closings/${day.id}/submit`).send({ actualCash: 0, varianceReason: 'x' });
    expect(early.status).toBe(400);
    expect(JSON.stringify(early.body)).toContain('Close the open till shifts first: Counter 1');

    // A short drawer needs a reason.
    const counted = Math.round((500 + unit - 10) * 100) / 100;
    const noReason = await api.post(`/api/v1/pos/shifts/${shift.id}/close`).send({ actualCash: counted });
    expect(noReason.status).toBe(400);
    expect(JSON.stringify(noReason.body)).toContain('short by 10.00');
    const closed = ok<Shift>(await api.post(`/api/v1/pos/shifts/${shift.id}/close`).send({ actualCash: counted, varianceReason: 'Change given twice' }));
    expect(closed).toMatchObject({ status: 'CLOSED', salesCount: 2, variance: '-10', closedByName: expect.any(String) });
    expect(Number(closed.actualCash)).toBeCloseTo(counted, 2);
    expect((await api.post(`/api/v1/pos/shifts/${shift.id}/close`).send({ actualCash: counted, varianceReason: 'again' })).status).toBe(400);

    // Closed: the till refuses again, until the next shift opens; a drawer that matches needs no reason.
    expect((await sell('CASH')).status).toBe(400);
    const next = ok<Shift>(await api.post('/api/v1/pos/shifts').send({ shopId: ctx.shopId, posProfileId: till.id, openingCash: 200 }));
    expect(ok<Shift>(await api.post(`/api/v1/pos/shifts/${next.id}/close`).send({ actualCash: 200 }))).toMatchObject({ status: 'CLOSED', variance: '0', salesCount: 0 });

    // The day can now be counted, and lists its shifts; no shift opens on a submitted day.
    ok(await api.post(`/api/v1/store-closings/${day.id}/submit`).send({ actualCash: counted + 200, varianceReason: 'Counted at close' }));
    const days = ok<{ id: string; shifts: { id: string; status: string; posProfile: { name: string } | null }[] }[]>(await api.get('/api/v1/store-closings'));
    expect(days.find((d) => d.id === day.id)?.shifts.map((s) => s.id)).toEqual([shift.id, next.id]);
    const late = await api.post('/api/v1/pos/shifts').send({ shopId: ctx.shopId, posProfileId: till.id, openingCash: 0 });
    expect(late.status).toBe(400);
    expect(JSON.stringify(late.body)).toContain('already submitted');
  });

  it('gives a shop without till profiles its own shift, leaves other tills alone, and keeps a till with an open shift on', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await stockUp(ctx, 20);
    const unit = await unitTotal(ctx);

    // No till profile: the shop's own shift takes the sale.
    const shopShift = ok<Shift>(await api.post('/api/v1/pos/shifts').send({ openingCash: 100 }));
    expect(shopShift.posProfileId).toBeNull();
    ok<Sale>(await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method: 'CASH', amount: unit }] }));
    // A till that doesn't ask for a shift sells without one, and its sale isn't the shop shift's.
    const plain = ok<{ id: string }>(await api.post('/api/v1/pos/profiles').send({ name: 'Counter 2', shopId: ctx.shopId }));
    ok<Sale>(await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, posProfileId: plain.id, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method: 'CASH', amount: unit }] }));
    const shop = ok<Shift>(await api.get(`/api/v1/pos/shifts/${shopShift.id}`));
    expect(shop.salesCount).toBe(1);
    expect(Number(shop.expectedCash)).toBeCloseTo(100 + unit, 2);

    // A till with an open shift can't be switched off or deleted.
    const tillShift = ok<Shift>(await api.post('/api/v1/pos/shifts').send({ posProfileId: plain.id, openingCash: 0 }));
    expect((await api.patch(`/api/v1/pos/profiles/${plain.id}`).send({ isActive: false })).status).toBe(400);
    expect((await api.delete(`/api/v1/pos/profiles/${plain.id}`)).status).toBe(400);
    ok(await api.post(`/api/v1/pos/shifts/${tillShift.id}/close`).send({ actualCash: unit, varianceReason: 'n/a' }));
    ok(await api.patch(`/api/v1/pos/profiles/${plain.id}`).send({ isActive: false }));
  });

  it("keeps each company's shifts to itself", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);
    const shift = ok<Shift>(await apiA.post('/api/v1/pos/shifts').send({ openingCash: 50 }));
    expect(ok<Shift[]>(await apiB.get('/api/v1/pos/shifts'))).toEqual([]);
    expect((await apiB.get(`/api/v1/pos/shifts/${shift.id}`)).status).toBe(404);
    expect((await apiB.post(`/api/v1/pos/shifts/${shift.id}/close`).send({ actualCash: 50 })).status).toBe(404);
    expect((await apiB.get('/api/v1/pos/shifts').query({ shopId: a.shopId })).status).toBeGreaterThanOrEqual(400);
    expect((await apiB.post('/api/v1/pos/shifts').send({ shopId: a.shopId, openingCash: 0 })).status).toBeGreaterThanOrEqual(400);
    const asB = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    expect(await asB(() => prisma.posShift.findUnique({ where: { id: shift.id } }))).toBeNull();
    const [row] = await prisma.$queryRaw<{ protected: boolean }[]>`SELECT (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname = 'pos_shifts'`;
    expect(row.protected).toBe(true);
  });
});
