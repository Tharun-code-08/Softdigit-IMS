import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Summary = {
  shop: { id: string; shopName: string };
  date: string;
  sales: { invoices: number; total: string; tax: string; creditNotes: number; credited: string; net: string };
  gst: {
    sections: { section: string; documents: number; taxable: string; cgst: string; sgst: string; igst: string }[];
    b2cs: { supplyType: string; placeOfSupply: string | null; rate: string; taxable: string; cgst: string; sgst: string; igst: string }[];
    warnings: string[];
  };
  takings: { byMethod: Record<string, number>; cash: string; total: string };
  shifts: { id: string; salesCount: number; status: string }[];
  closing: { id: string; status: string } | null;
};

/** B4c: a shop's day: its sales, GST for B2C small supplies, the money taken by method, shifts and store closing. */
describe('POS day summary (e2e)', () => {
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
        supplierName: 'Summary supplier',
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity, purchaseRate: 5 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
  }

  it("sums a shop's day: two counter sales at 18% GST, cash and UPI, in one shift", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await stockUp(ctx, 10);
    // 100 + 18% GST (9 + 9) = 118 a unit.
    await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.product.update({ where: { id: ctx.productId }, data: { sellingPrice: 100, gstRate: 18, hsnCode: null } }));

    const shift = ok<{ id: string; businessDate: string }>(await api.post('/api/v1/pos/shifts').send({ openingCash: 200 }));
    const sell = (method: string) => api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, lines: [{ productId: ctx.productId, quantity: 1 }], payments: [{ method, amount: 118 }] });
    ok(await sell('CASH'));
    ok(await sell('UPI'));
    const date = shift.businessDate.slice(0, 10);

    const summary = ok<Summary>(await api.get('/api/v1/pos/day-summary').query({ shopId: ctx.shopId, date }));
    expect(summary.date).toBe(date);
    expect(summary.shop.id).toBe(ctx.shopId);
    expect(summary.sales).toMatchObject({ invoices: 2, total: '236', tax: '36', creditNotes: 0, credited: '0', net: '236' });
    expect(summary.takings.byMethod).toEqual({ CASH: 118, UPI: 118 });
    expect(summary.takings).toMatchObject({ cash: '118', total: '236' });
    // Walk-in buyers: B2C small, one row for the rate (intra-state: CGST and SGST).
    expect(summary.gst.b2cs).toEqual([expect.objectContaining({ supplyType: 'INTRA', rate: '18', taxable: '200.00', cgst: '18.00', sgst: '18.00', igst: '0.00' })]);
    expect(summary.gst.sections.find((s) => s.section === 'B2CS')).toMatchObject({ documents: 2, taxable: '200.00' });
    expect(summary.shifts).toEqual([expect.objectContaining({ id: shift.id, status: 'OPEN', salesCount: 2 })]);
    expect(summary.closing).toBeNull();

    // The store day shows once it is opened; the day before has nothing.
    ok(await api.post('/api/v1/store-closings').send({ closingDate: date }));
    expect(ok<Summary>(await api.get('/api/v1/pos/day-summary').query({ date })).closing).toMatchObject({ status: 'DRAFT' });
    const before = new Date(`${date}T00:00:00.000Z`);
    before.setUTCDate(before.getUTCDate() - 1);
    const quiet = ok<Summary>(await api.get('/api/v1/pos/day-summary').query({ date: before.toISOString().slice(0, 10) }));
    expect(quiet.sales.invoices).toBe(0);
    expect(quiet.gst.b2cs).toEqual([]);
    expect(quiet.takings.total).toBe('0');
    expect((await api.get('/api/v1/pos/day-summary').query({ date: 'yesterday' })).status).toBe(400);
  });

  it("keeps each company's shop days to itself", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    expect((await authed(app, b.token).get('/api/v1/pos/day-summary').query({ shopId: a.shopId })).status).toBeGreaterThanOrEqual(400);
    expect(ok<Summary>(await authed(app, a.token).get('/api/v1/pos/day-summary')).shop.id).toBe(a.shopId);
  });
});
