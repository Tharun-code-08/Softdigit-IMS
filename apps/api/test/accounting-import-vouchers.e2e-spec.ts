import type { INestApplication } from '@nestjs/common';
import { ImportStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { accountBalance, activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Job = { id: string; status: ImportStatus; mapping: Record<string, number | null> };

const csv = (rows: (string | number)[][]) => Buffer.from(rows.map((r) => r.join(',')).join('\n') + '\n');

/**
 * Imported opening stock posts to the ledger once the books are active (and its
 * rollback reverses it), so Stock In Hand keeps matching the stock ledger.
 */
describe('Opening stock import vouchers (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  async function settle(api: Api, id: string): Promise<Job> {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const current = unwrap<Job>((await api.get(`/api/v1/imports/${id}`).expect(200)).body);
      if (!([ImportStatus.VALIDATING, ImportStatus.IMPORTING, ImportStatus.ROLLBACK_PENDING] as ImportStatus[]).includes(current.status)) return current;
      if (Date.now() > deadline) throw new Error(`Import ${id} still ${current.status}`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  it('posts imported opening stock as a stock adjustment and reverses it on rollback', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const { accounts } = await activateBooks(app, ctx);
    const sku = `IMPV-${uniqueCode('S')}`.slice(0, 40);
    await api
      .post('/api/v1/products')
      .send({ productCode: sku, description: 'Imported widget', uom: 'PCS', category: 'e2e', purchasePrice: 12, sellingPrice: 20, plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }] })
      .expect(201);

    // Upload, accept the suggested mapping, validate, confirm: 10 at 12.
    const uploaded = await api
      .post('/api/v1/imports')
      .set('Idempotency-Key', `imp-vouchers-${Date.now()}`)
      .field('domain', 'OPENING_STOCK')
      .field('defaultShopId', ctx.shopId)
      .attach('file', csv([['SKU', 'Quantity', 'Unit Cost'], [sku, '10', '12']]), { filename: 'stock.csv', contentType: 'text/csv' });
    expect({ status: uploaded.status, error: uploaded.body?.error }).toEqual({ status: 201, error: undefined });
    const job = unwrap<Job>(uploaded.body);
    await api.put(`/api/v1/imports/${job.id}/mapping`).send({ mapping: job.mapping, defaultShopId: ctx.shopId }).expect(200);
    expect((await settle(api, job.id)).status).toBe(ImportStatus.READY_TO_IMPORT);
    await api.post(`/api/v1/imports/${job.id}/confirm`).send({}).expect(200);
    expect((await settle(api, job.id)).status).toBe(ImportStatus.COMPLETED);

    // Dr Stock In Hand 120 / Cr Stock Adjustment 120, matching the stock ledger.
    expect(await accountBalance(app, ctx.companyId, accounts.stock_in_hand, ctx.shopId)).toBe('120.00');
    expect(await accountBalance(app, ctx.companyId, accounts.stock_adjustment, ctx.shopId)).toBe('-120.00');
    const summary = await asSystem(() => prisma.stockSummary.aggregate({ where: { shopId: ctx.shopId }, _sum: { stockValue: true } }));
    expect(Number(summary._sum.stockValue ?? 0).toFixed(2)).toBe('120.00');

    // Rolling the import back reverses its voucher.
    await api.post(`/api/v1/imports/${job.id}/rollback`).send({ reason: 'Wrong warehouse' }).expect(202);
    expect((await settle(api, job.id)).status).toBe(ImportStatus.ROLLED_BACK);
    expect(await accountBalance(app, ctx.companyId, accounts.stock_in_hand, ctx.shopId)).toBe('0.00');
    const reversal = await asSystem(() => prisma.glVoucher.findFirst({ where: { companyId: ctx.companyId, sourceType: 'DATA_IMPORT', sourceId: job.id, reversesVoucherId: { not: null } } }));
    expect(reversal).not.toBeNull();
    expect(unwrap<{ balanced: boolean }>((await api.get('/api/v1/accounting/reports/trial-balance').expect(200)).body).balanced).toBe(true);
  });
});
