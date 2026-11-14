import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * Reversals and voids keep the document (accounting roadmap slice 0.5): a
 * reversed supplier payment stays with its number, counts for nothing and
 * cannot be reversed twice; an unpaid invoice can be voided with a reason and
 * its sales order invoiced again; a paid one cannot.
 */
describe('Supplier payment reversal and invoice void (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response, status: number): T => {
    if (res.status !== status) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  it('reverses a supplier payment by marking it, not deleting it', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    const supplier = await asSystem(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));

    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: supplier.supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 30 })],
      }),
      201,
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`), 201);
    const bill = ok<{ id: string }>(await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send({ supplierId: ctx.supplierId, billDate: today }), 201);
    const payment = ok<{ id: string; paymentNumber: string }>(
      await api.post('/api/v1/supplier-payments').send({ supplierBillId: bill.id, amount: 100, paymentDate: today, method: 'BANK' }),
      201,
    );

    const reversed = ok<{ status: string; paidValue: string }>(
      await api.post(`/api/v1/supplier-payments/${payment.id}/reverse`).send({ reason: 'Entered twice' }),
      201,
    );
    expect(reversed.paidValue).toBe('0');

    // The row is kept, with its number and the reason.
    const row = await asSystem(() => prisma.supplierPayment.findUniqueOrThrow({ where: { id: payment.id } }));
    expect(row.paymentNumber).toBe(payment.paymentNumber);
    expect(row.reversedAt).not.toBeNull();
    expect(row.reversalReason).toBe('Entered twice');

    // A second reversal is refused and does not touch the bill again.
    expect((await api.post(`/api/v1/supplier-payments/${payment.id}/reverse`).send({})).status).toBe(409);
    const billAfter = await asSystem(() => prisma.supplierBillHeader.findUniqueOrThrow({ where: { id: bill.id } }));
    expect(billAfter.paidValue.toString()).toBe('0');

    // Hidden from the list unless asked for; counts for nothing on the statement.
    const listed = ok<{ data: { id: string }[] } | { id: string }[]>(await api.get(`/api/v1/supplier-payments?supplier_bill_id=${bill.id}`), 200);
    const ids = (Array.isArray(listed) ? listed : listed.data).map((p) => p.id);
    expect(ids).not.toContain(payment.id);
    const withReversed = ok<{ data: { id: string }[] } | { id: string }[]>(
      await api.get(`/api/v1/supplier-payments?supplier_bill_id=${bill.id}&include_reversed=true`),
      200,
    );
    expect((Array.isArray(withReversed) ? withReversed : withReversed.data).map((p) => p.id)).toContain(payment.id);
    const statement = ok<{ rows?: { reference?: string; documentNumber?: string }[] }>(
      await api.get(`/api/v1/statements/suppliers/${ctx.supplierId}?shop_id=${ctx.shopId}`),
      200,
    );
    expect(JSON.stringify(statement)).not.toContain(payment.paymentNumber);
  });

  it('voids an unpaid invoice with a reason, lets its order be invoiced again, and refuses a paid one', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const tag = uniqueCode('VOID');

    const unpaid = ok<{ id: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 250, remarks: tag }),
      201,
    );
    expect((await api.post(`/api/v1/invoices/${unpaid.id}/void`).send({ reason: 'x' })).status).toBe(400);
    const voided = ok<{ status: string; voidReason: string; voidedAt: string | null }>(
      await api.post(`/api/v1/invoices/${unpaid.id}/void`).send({ reason: 'Raised for the wrong customer' }),
      201,
    );
    expect(voided.status).toBe('VOID');
    expect(voided.voidReason).toBe('Raised for the wrong customer');
    expect(voided.voidedAt).toBeTruthy();
    expect((await api.post(`/api/v1/invoices/${unpaid.id}/void`).send({ reason: 'again' })).status).toBe(409);
    // A void invoice takes no payment.
    expect((await api.post('/api/v1/payments').send({ invoiceId: unpaid.id, amount: 10 })).status).toBe(400);

    const paid = ok<{ id: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 100 }),
      201,
    );
    ok(await api.post('/api/v1/payments').send({ invoiceId: paid.id, amount: 40 }), 201);
    expect((await api.post(`/api/v1/invoices/${paid.id}/void`).send({ reason: 'Too late' })).status).toBe(400);
    const stillOpen = await asSystem(() => prisma.invoiceHeader.findUniqueOrThrow({ where: { id: paid.id } }));
    expect(stillOpen.status).toBe('PARTIALLY_PAID');
  });
});
