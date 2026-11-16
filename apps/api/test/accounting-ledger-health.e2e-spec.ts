import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { LedgerHealthProcessor } from '../src/modules/accounting/health/ledger-health.jobs';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Run = { id: string; status: string; trigger: string; checks: { key: string; ok: boolean; differences: { label: string; difference: string }[] }[] };

/**
 * The ledger health check (accounting roadmap slice 2.6b): with books kept in
 * step every check passes; stock that moved without a voucher is caught shop by
 * shop; runs are kept, and the nightly job runs it for every company with
 * active books.
 */
describe('Ledger health check (e2e)', () => {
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

  it('passes while the books agree, catches stock moved without a voucher, and keeps each run', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);

    // A receipt, its bill, an invoice and a receipt of money: every balance moves in step.
    const supplier = await TenantContext.runWithSystemAccess(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: supplier.supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 30 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    ok(await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send({ supplierId: ctx.supplierId, billDate: today }));
    const invoice = ok<{ id: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 100, invoiceDate: today }));
    ok(await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 40, method: 'CASH' }));

    const first = ok<Run>(await api.post('/api/v1/accounting/health/run'));
    expect(first.status).toBe('OK');
    expect(first.checks.map((c) => [c.key, c.ok])).toEqual([
      ['ledger_balanced', true],
      ['stock_matches', true],
      ['receivables_match', true],
      ['payables_match', true],
      ['vouchers_complete', true],
    ]);
    expect(ok<unknown[]>(await api.get('/api/v1/accounting/health/missing-vouchers'))).toEqual([]);

    // Stock written straight to the stock ledger (no document, no voucher) is caught for that shop.
    await TenantContext.runWithSystemAccess(() =>
      prisma.stockLedger.create({
        data: { transactionType: 'ADJUSTMENT', transactionRef: 'E2E-UNPOSTED', transactionDate: new Date(), shopId: ctx.shopId, productId: ctx.productId, inQty: 1, unitRate: 30, value: 30, balanceQty: 0 },
      }),
    );
    const second = ok<Run>(await api.post('/api/v1/accounting/health/run'));
    expect(second.status).toBe('ISSUES');
    const stock = second.checks.find((c) => c.key === 'stock_matches')!;
    expect(stock.ok).toBe(false);
    expect(stock.differences).toEqual([expect.objectContaining({ difference: '-30.00' })]);

    // An invoice that reached the database without its voucher (written straight in) is named.
    const [lastInvoice] = await TenantContext.runWithSystemAccess(() => prisma.invoiceHeader.findMany({ where: { id: invoice.id }, select: { invoiceNumber: true } }));
    const stray = await TenantContext.runWithSystemAccess(() =>
      prisma.invoiceHeader.create({
        data: { invoiceNumber: `${lastInvoice.invoiceNumber}-X`, invoiceDate: new Date(`${today}T00:00:00.000Z`), customerId: ctx.customerId, shopId: ctx.shopId, totalValue: 250, status: 'ISSUED', currency: 'INR' },
      }),
    );
    expect(ok<{ documentType: string; documentId: string; number: string; amount: string }[]>(await api.get('/api/v1/accounting/health/missing-vouchers'))).toEqual([
      { documentType: 'INVOICE', documentId: stray.id, number: stray.invoiceNumber, date: today, amount: '250.00' },
    ]);
    const third = ok<Run>(await api.post('/api/v1/accounting/health/run'));
    const vouchers = third.checks.find((c) => c.key === 'vouchers_complete')!;
    expect(vouchers.ok).toBe(false);
    expect(vouchers.differences).toEqual([expect.objectContaining({ label: `${stray.invoiceNumber} (invoice, ${today})`, difference: '-250.00' })]);

    // Runs are kept, newest first; one run can be read again, and its differences downloaded.
    const history = ok<Run[]>(await api.get('/api/v1/accounting/health?take=3'));
    expect(history.map((r) => r.id)).toEqual([third.id, second.id, first.id]);
    expect(ok<Run>(await api.get(`/api/v1/accounting/health/${second.id}`)).checks.find((c) => c.key === 'stock_matches')?.ok).toBe(false);
    const csv = await api.get(`/api/v1/accounting/health/${third.id}/csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(`"Every posted document has its voucher","No","${stray.invoiceNumber} (invoice, ${today})","0","250","-250"`);
    expect(csv.text).toContain('"Ledger balances","Yes","","","",""');
    // Another company's run is not found.
    const other = await seedWorkflowMasterData(app);
    await activateBooks(app, other);
    expect((await authed(app, other.token).get(`/api/v1/accounting/health/${third.id}`)).status).toBe(404);

    // The nightly job runs it for every company with active books, this one included.
    await app.get(LedgerHealthProcessor).process({} as never);
    const scheduled = await TenantContext.runWithSystemAccess(() => prisma.ledgerHealthRun.findFirst({ where: { companyId: ctx.companyId, trigger: 'SCHEDULED' } }));
    expect(scheduled?.status).toBe('ISSUES');
  });
});
