import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Ret = { id: string; returnNumber: string; status: string };
type Ewb = { id: string; status: string; invoiceId: string | null };

/**
 * Mobile 3.4, A18: a supplier return and an e-way bill made from an invoice are made once per idempotency key, even
 * when the retry arrives while the first is still running (without a key, a second e-way bill for the same invoice is
 * made, as the website allows).
 */
describe('Phone supplier returns and e-way bills: safe retries (e2e)', () => {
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

  it('makes one supplier return per key', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const supplierName = ok<{ supplierName: string }>(await api.get(`/api/v1/suppliers/${ctx.supplierId}`)).supplierName;
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName, items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 20 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const grItem = ok<{ items: { id: string }[] }>(await api.get(`/api/v1/goods-receipts/${gr.id}`)).items[0];
    const body = { goodsReceiptId: gr.id, items: [{ goodsReceiptItemId: grItem.id, returnQty: 2, reasonCode: 'DAMAGED' }] };

    const key = uniqueCode('srt');
    const twice = await Promise.all([1, 2].map(() => api.post('/api/v1/returns/supplier').set('X-Idempotency-Key', key).send(body)));
    const ret = ok<Ret>(twice[0]);
    expect(ok<Ret>(twice[1]).id).toBe(ret.id);
    expect(ok<Ret>(await api.post('/api/v1/returns/supplier').send({ ...body, idempotencyKey: key })).id).toBe(ret.id);
    expect(await asSystem(() => prisma.supplierReturn.count({ where: { goodsReceiptId: gr.id } }))).toBe(1);
    expect((await api.post('/api/v1/returns/supplier').set('X-Idempotency-Key', key).send({ ...body, remarks: 'other' })).status).toBe(409);
  });

  it('makes one e-way bill from an invoice per key', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const invoice = ok<{ id: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ description: 'Steel rods', quantity: 10, unitPrice: 6000, gstRate: 18, hsnCode: '7214' }] }),
    );
    const body = { invoiceId: invoice.id, vehicleNumber: 'TN01AB1234', distanceKm: 120 };

    const key = uniqueCode('ewb');
    const twice = await Promise.all([1, 2].map(() => api.post('/api/v1/eway-bills/from-invoice').set('X-Idempotency-Key', key).send(body)));
    const bill = ok<Ewb>(twice[0]);
    expect(ok<Ewb>(twice[1]).id).toBe(bill.id);
    expect(await asSystem(() => prisma.ewayBill.count({ where: { invoiceId: invoice.id } }))).toBe(1);
    expect((await api.post('/api/v1/eway-bills/from-invoice').set('X-Idempotency-Key', key).send({ ...body, distanceKm: 150 })).status).toBe(409);
    // Without a key a second draft is made, as before.
    ok(await api.post('/api/v1/eway-bills/from-invoice').send(body));
    expect(await asSystem(() => prisma.ewayBill.count({ where: { invoiceId: invoice.id } }))).toBe(2);
  });
});
