import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { closePdfBrowser } from '../src/common/pdf/html-to-pdf.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Returnable = { refusal: string | null; lines: { billLineNo: number; sold: string; remaining: string }[] };
type Ret = { id: string; status: string; canHandBack: string; handedBack: string };
type Quote = { id: string; status: string; sendBy: string };

/**
 * A return started from its bill (what is left, no double, cancel a draft, cash handed back and counted at day
 * closing), a draft quotation deleted or agreed in person, the reasons an e-way bill is not ready, and the till
 * receipt of a bill.
 */
describe('Phone sales repairs (e2e)', () => {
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
    await closePdfBrowser();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  /** Stock in, then two of the product sold for cash at 50 each, with no GST to keep the sums plain. */
  async function cashSale(ctx: WorkflowContext) {
    const api = authed(app, ctx.token);
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'Till supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 5, purchaseRate: 5 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { gstRate: 0, sellingPrice: 50 } }));
    const sale = ok<{ invoice: { id: string } }>(
      await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: ctx.customerId, lines: [{ productId: ctx.productId, quantity: 2 }], payments: [{ method: 'CASH', amount: 100 }] }),
    );
    return sale.invoice.id;
  }

  it('takes a till sale back from its bill and hands the cash back once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const invoiceId = await cashSale(ctx);
    const bill = ok<{ billLines?: unknown[] }>(await api.get(`/api/v1/invoices/${invoiceId}`));
    expect(bill.billLines).toHaveLength(1);

    const left = async () => Number(ok<Returnable>(await api.get('/api/v1/returns/customer/returnable').query({ invoiceId })).lines[0].remaining);
    expect(await left()).toBe(2);

    const body = { shopId: ctx.shopId, customerId: ctx.customerId, invoiceId, reason: 'Unwanted', items: [{ productId: ctx.productId, quantity: 1, billLineNo: 1 }] };
    const preview = ok<{ refusal: string | null; totalValue: string; canBeHandedBack: string }>(await api.post('/api/v1/returns/customer/preview').send(body));
    expect([preview.refusal, Number(preview.totalValue), Number(preview.canBeHandedBack)]).toEqual([null, 50, 50]);

    const first = ok<Ret>(await api.post('/api/v1/returns/customer').send(body));
    const second = ok<Ret>(await api.post('/api/v1/returns/customer').send(body));
    // Both are spoken for: nothing is left, and a third is refused.
    const third = await api.post('/api/v1/returns/customer').send(body);
    expect(third.status).toBe(400);
    expect(third.body.error.message).toContain('can still be returned');
    expect(ok<Ret>(await api.post(`/api/v1/returns/customer/${second.id}/cancel`)).status).toBe('CANCELLED');
    expect(await left()).toBe(1);

    const closing = ok<{ id: string }>(await api.post('/api/v1/store-closings').send({ shopId: ctx.shopId, openingCash: 100 }));
    ok(await api.post(`/api/v1/returns/customer/${first.id}/post`));
    expect((await api.post(`/api/v1/returns/customer/${first.id}/cancel`)).status).toBe(400);
    expect(Number(ok<Ret>(await api.get(`/api/v1/returns/customer/${first.id}`)).canHandBack)).toBe(50);

    const tooMuch = await api.post(`/api/v1/returns/customer/${first.id}/refund`).send({ amount: 60 });
    expect(tooMuch.status).toBe(400);
    const key = uniqueCode('refund');
    const handBack = () => api.post(`/api/v1/returns/customer/${first.id}/refund`).set('X-Idempotency-Key', key).send({ amount: 50 });
    const refund = ok<{ id: string }>(await handBack());
    expect(ok<{ id: string }>(await handBack()).id).toBe(refund.id);
    expect(await asSystem(() => prisma.customerRefund.count({ where: { returnId: first.id } }))).toBe(1);
    expect(Number(ok<Ret>(await api.get(`/api/v1/returns/customer/${first.id}`)).handedBack)).toBe(50);

    // 100 in the drawer to start, 100 taken, 50 handed back.
    const listed = ok<{ id: string; cashRefunds: string; expectedCash: string }[]>(await api.get('/api/v1/store-closings').query({ shop_id: ctx.shopId }));
    const draft = listed.find((row) => row.id === closing.id)!;
    expect([Number(draft.cashRefunds), Number(draft.expectedCash)]).toEqual([50, 150]);

    const receipt = await api.get(`/api/v1/documents/pos-bill/${invoiceId}/pdf`);
    expect(receipt.status).toBe(200);
    expect(receipt.headers['content-type']).toMatch(/pdf/);
  });

  it('deletes a draft quotation, or accepts one agreed in person', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const quote = async () => ok<Quote>(await api.post('/api/v1/sales-quotations').send({ customerId: ctx.customerId, items: [{ productId: ctx.productId, quantity: 2, unitPrice: 100 }] }));

    const thrown = await quote();
    expect(ok<Quote>(await api.get(`/api/v1/sales-quotations/${thrown.id}`)).sendBy).toBe('email');
    await asSystem(() => prisma.customer.update({ where: { id: ctx.customerId }, data: { email: null } }));
    // No email, and no WhatsApp number connected: the screen is told not to offer sending.
    expect(ok<Quote>(await api.get(`/api/v1/sales-quotations/${thrown.id}`)).sendBy).toBe('none');
    expect(ok<{ deleted: boolean }>(await api.delete(`/api/v1/sales-quotations/${thrown.id}`)).deleted).toBe(true);
    expect((await api.get(`/api/v1/sales-quotations/${thrown.id}`)).status).toBe(404);

    const agreed = await quote();
    expect((await api.post(`/api/v1/sales-quotations/${agreed.id}/accept`)).status).toBe(400);
    expect(ok<Quote>(await api.post(`/api/v1/sales-quotations/${agreed.id}/accept`).send({ agreedInPerson: true })).status).toBe('ACCEPTED');
    expect((await api.delete(`/api/v1/sales-quotations/${agreed.id}`)).status).toBe(400);
  });

  it('says what an e-way bill still lacks', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const invoice = ok<{ id: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ description: 'Steel rods', quantity: 10, unitPrice: 6000, gstRate: 18, hsnCode: '7214' }] }),
    );
    const bill = ok<{ id: string }>(await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: invoice.id }));
    const refused = await api.post(`/api/v1/eway-bills/${bill.id}/generate`).send({ ewayBillNumber: '331009876543' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('Distance (km) is required');
    expect(refused.body.error.details).toContain('Vehicle number is required for road transport');
  });
});
