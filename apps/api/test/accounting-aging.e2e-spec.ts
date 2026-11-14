import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type AgingRow = { partyId: string; buckets: string[]; total: string; unallocated: string; net: string; documents?: { number: string; days: number; bucket: number; open: string }[] };
type Aging = { columns: string[]; rows: AgingRow[]; totals: { net: string } };
type Summary = { rows: { partyId: string; opening: string; charged: string; settled: string; closing: string }[] };
type Ledger = { openingBalance: string; closingBalance: string; lines: { reference: string | null; debit: string; credit: string; balance: string }[] };

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Receivable and payable aging, party balances and party ledgers (accounting
 * roadmap slice 3.4a): open documents fall in buckets by days overdue (or since
 * the document), unapplied credit sits beside them, and the net agrees with the
 * party's ledger balance and summary.
 */
describe('Aging and party reports (e2e)', () => {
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

  it('ages open documents, shows unallocated credit, and agrees with the party ledger', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);
    const inv = async (total: number, dueDate: string) =>
      ok<{ id: string; invoiceNumber: string }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: total, invoiceDate: today, dueDate }));
    const notDue = await inv(100, shift(today, 10));
    const late = await inv(200, shift(today, -45));
    const veryLate = await inv(300, shift(today, -100));
    // An unapplied credit note sits beside the buckets.
    ok(await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, reason: 'Goodwill', items: [{ description: 'Discount', quantity: 1, unitPrice: 50 }] }));

    const byDue = ok<Aging>(await api.get('/api/v1/accounting/reports/aging').query({ side: 'RECEIVABLE', detail: 'true' }));
    expect(byDue.columns).toEqual(['Not due', '1–30', '31–60', '61–90', '91–120', 'Over 120']);
    const row = byDue.rows.find((r) => r.partyId === ctx.customerId)!;
    expect(row).toMatchObject({ buckets: ['100.00', '0.00', '200.00', '0.00', '300.00', '0.00'], total: '600.00', unallocated: '50.00', net: '550.00' });
    expect(row.documents!.map((d) => [d.number, d.days])).toEqual([
      [veryLate.invoiceNumber, 100],
      [late.invoiceNumber, 45],
      [notDue.invoiceNumber, -10],
    ]);

    // Custom buckets, and by document date (all issued today).
    const custom = ok<Aging>(await api.get('/api/v1/accounting/reports/aging').query({ side: 'RECEIVABLE', buckets: '60' }));
    expect(custom.columns).toEqual(['Not due', '1–60', 'Over 60']);
    expect(custom.rows.find((r) => r.partyId === ctx.customerId)!.buckets).toEqual(['100.00', '200.00', '300.00']);
    const byDate = ok<Aging>(await api.get('/api/v1/accounting/reports/aging').query({ side: 'RECEIVABLE', basis: 'POSTING_DATE' }));
    expect(byDate.rows.find((r) => r.partyId === ctx.customerId)!.buckets[0]).toBe('600.00');
    expect((await api.get('/api/v1/accounting/reports/aging').query({ side: 'RECEIVABLE', buckets: '60,30' })).status).toBe(400);

    // The ledger agrees: the customer's balance is the aging net.
    const summary = ok<Summary>(await api.get('/api/v1/accounting/reports/party-summary').query({ side: 'RECEIVABLE' }));
    expect(summary.rows.find((r) => r.partyId === ctx.customerId)).toMatchObject({ opening: '0.00', charged: '600.00', settled: '50.00', closing: '550.00' });
    const ledger = ok<Ledger>(await api.get('/api/v1/accounting/reports/party-ledger').query({ partyType: 'CUSTOMER', partyId: ctx.customerId }));
    expect(ledger.lines).toHaveLength(4);
    expect(ledger.closingBalance).toBe('550.00');

    // Payables: a bill from a goods receipt, due under the supplier default (none: by its date).
    const supplier = await TenantContext.runWithSystemAccess(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId } }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({
        grDate: today,
        shopId: ctx.shopId,
        supplierName: supplier.supplierName,
        items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 4, purchaseRate: 25 })],
      }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    ok(await api.post(`/api/v1/supplier-bills/from-gr/${gr.id}`).send({ supplierId: ctx.supplierId, billDate: today, dueDate: shift(today, 15) }));
    const payable = ok<Aging>(await api.get('/api/v1/accounting/reports/aging').query({ side: 'PAYABLE' }));
    expect(payable.rows.find((r) => r.partyId === ctx.supplierId)).toMatchObject({ total: '100.00', net: '100.00' });
    const supplierSummary = ok<Summary>(await api.get('/api/v1/accounting/reports/party-summary').query({ side: 'PAYABLE' }));
    expect(supplierSummary.rows.find((r) => r.partyId === ctx.supplierId)).toMatchObject({ charged: '100.00', closing: '100.00' });
  });
});
