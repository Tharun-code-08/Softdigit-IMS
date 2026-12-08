import type { INestApplication } from '@nestjs/common';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Page<T> = { rows: T[]; pagination: { page: number; limit: number; totalCount: number }; summary?: Record<string, unknown> };

/**
 * UI audit follow-ups: PO and sales reports total and export every page; the registers and the
 * journal and payment entry lists page and search on the server when asked, and keep their plain
 * lists for callers that do not ask (phone app, desktop apps, API keys).
 */
describe('Report totals, exports and server paging (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('totals and exports every purchase order, and pages the registers only when asked', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await TenantContext.runWithSystemAccess(async () => {
      await prisma.purchaseOrderHeader.createMany({
        data: Array.from({ length: 7 }, (_, i) => ({
          poNumber: `PO-PG-${i}`,
          poDate: new Date(i < 3 ? '2026-10-10' : '2026-11-10'),
          shopId: ctx.shopId,
          supplier: i % 2 ? 'Acme Traders' : 'Bharat Supplies',
          totalValue: 100 + i,
        })),
      });
      await prisma.goodsReceiptHeader.createMany({
        data: Array.from({ length: 5 }, (_, i) => ({ grNumber: `GR-PG-${i}`, grDate: new Date('2026-11-12'), shopId: ctx.shopId, supplierName: i === 4 ? 'Zebra Foods' : 'Acme Traders' })),
      });
      await prisma.goodsIssueHeader.createMany({
        data: [
          { giNumber: 'GI-PG-1', giDate: new Date('2026-10-12'), shopId: ctx.shopId, issueReason: 'DAMAGE', issueType: 'OTHER' },
          { giNumber: 'GI-PG-2', giDate: new Date('2026-11-12'), shopId: ctx.shopId, issueReason: 'SAMPLE', issueType: 'OTHER' },
        ],
      });
    });
    const range = 'date_from=2026-10-01&date_to=2026-11-30';

    // Monthly totals and the KPI cover all 7, though the page holds 2.
    const po = unwrap<{ rows: unknown[]; monthly: { month: string; count: number; totalValue: number }[]; kpis: { totalValue: number }; pagination: { totalCount: number } }>(
      (await api.get(`/api/v1/reports/po-summary?${range}&limit=2`).expect(200)).body,
    );
    expect(po.rows).toHaveLength(2);
    expect(po.pagination.totalCount).toBe(7);
    expect(po.kpis.totalValue).toBe(721);
    expect(po.monthly).toEqual([
      { month: '2026-10', count: 3, totalValue: 303 },
      { month: '2026-11', count: 4, totalValue: 418 },
    ]);

    // The export holds every matching row, with the filters applied.
    const csv = await api.get(`/api/v1/reports/po-summary/export?${range}&supplier=acme`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.text.trim().split('\n');
    expect(lines[0].replace(/"/g, '')).toBe('PO Number,Date,Supplier,Status,Total Value');
    expect(lines).toHaveLength(1 + 3);
    expect(csv.headers['x-export-truncated']).toBeUndefined();
    await api.get(`/api/v1/reports/sales-summary/export?${range}&format=excel`).expect(200);

    // Registers: a plain list without page; { rows, pagination, summary } with it.
    const plain = unwrap<unknown[]>((await api.get(`/api/v1/reports/gr-register?${range}`).expect(200)).body);
    expect(Array.isArray(plain)).toBe(true);
    expect(plain).toHaveLength(5);
    const grPage = unwrap<Page<{ grNumber: string }>>((await api.get(`/api/v1/reports/gr-register?${range}&page=1&limit=2&q=acme`).expect(200)).body);
    expect(grPage.rows).toHaveLength(2);
    expect(grPage.pagination).toEqual({ page: 1, limit: 2, totalCount: 4 });
    expect(grPage.summary).toEqual({ totalValue: 0, itemCount: 0 });

    const giPage = unwrap<Page<{ giNumber: string }>>((await api.get(`/api/v1/reports/gi-register?${range}&page=1&reason=SAMPLE`).expect(200)).body);
    expect(giPage.rows.map((r) => r.giNumber)).toEqual(['GI-PG-2']);
    expect(giPage.summary).toEqual({ monthly: [{ month: '2026-11', count: 1 }], reasons: ['DAMAGE', 'SAMPLE'] });

    expect(Array.isArray(unwrap((await api.get(`/api/v1/reports/stock-ledger?${range}`).expect(200)).body))).toBe(true);
    const ledgerPage = unwrap<Page<unknown>>((await api.get(`/api/v1/reports/stock-ledger?${range}&page=1`).expect(200)).body);
    expect(ledgerPage.pagination.page).toBe(1);
    expect(Array.isArray(unwrap((await api.get('/api/v1/reports/low-stock').expect(200)).body))).toBe(true);
    const lowPage = unwrap<Page<unknown>>((await api.get('/api/v1/reports/low-stock?page=1').expect(200)).body);
    expect(lowPage.summary).toEqual({ bands: expect.any(Object) });
  });

  it('pages and searches journal and payment entries only when asked', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });
    const api = authed(app, ctx.token);
    await api.post('/api/v1/accounting/setup').send({}).expect(201);
    const accounts = unwrap<{ id: string; templateKey: string | null }[]>((await api.get('/api/v1/accounting/accounts').expect(200)).body);
    const acc = Object.fromEntries(accounts.filter((a) => a.templateKey).map((a) => [a.templateKey!, a.id]));
    const status = unwrap<{ currentFiscalYear: { start: string } }>((await api.get('/api/v1/accounting/status').expect(200)).body);
    const day = status.currentFiscalYear.start.slice(0, 8) + '15';
    for (const remarks of ['Shop rent', 'Electricity', 'Shop rent arrears']) {
      await api
        .post('/api/v1/accounting/journal-entries')
        .send({ postingDate: day, remarks, lines: [{ accountId: acc.office_rent, debit: 10, shopId: ctx.shopId }, { accountId: acc.cash, credit: 10 }] })
        .expect(201);
    }

    expect(unwrap<unknown[]>((await api.get('/api/v1/accounting/journal-entries').expect(200)).body)).toHaveLength(3);
    const page = unwrap<Page<{ remarks: string }>>((await api.get('/api/v1/accounting/journal-entries?page=1&limit=1&q=rent').expect(200)).body);
    expect(page.rows).toHaveLength(1);
    expect(page.pagination).toEqual({ page: 1, limit: 1, totalCount: 2 });
    expect((await api.get('/api/v1/accounting/journal-entries?page=0')).status).toBe(400);

    expect(Array.isArray(unwrap((await api.get('/api/v1/accounting/payment-entries').expect(200)).body))).toBe(true);
    const payments = unwrap<Page<unknown>>((await api.get('/api/v1/accounting/payment-entries?page=1&unallocated=true&q=nobody').expect(200)).body);
    expect(payments).toEqual({ rows: [], pagination: { page: 1, limit: 50, totalCount: 0 } });
  });
});
