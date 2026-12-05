import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/**
 * SaaS invoice numbers are unique across the platform. A tenant's own billing page backfills its missing invoice inside
 * a tenant-scoped request, where row-level security hides other tenants' invoices; numbering must still never reuse a
 * number another tenant holds, even when two tenants are invoiced at the same moment.
 */
describe('Subscription invoice numbers across tenants (e2e)', () => {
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

  it('two tenants invoiced at once through their own billing pages get distinct numbers', async () => {
    if (!E2E_DB_ENABLED) return;
    // Paid tenants with no invoice yet: opening the billing page issues their first one.
    // (Seeded one at a time: the fixture's company codes are time-based. The billing requests below run at once.)
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const c = await seedWorkflowMasterData(app);
    const lists = await Promise.all([a, b, c].map((ctx) => authed(app, ctx.token).get('/api/v1/billing/invoices')));
    expect(lists.map((r) => r.status)).toEqual([200, 200, 200]);

    const invoices = await TenantContext.runWithSystemAccess(() =>
      prisma.subscriptionInvoice.findMany({ where: { companyId: { in: [a.companyId, b.companyId, c.companyId] } }, select: { companyId: true, invoiceNumber: true } }),
    );
    expect(invoices).toHaveLength(3);
    const numbers = invoices.map((i) => i.invoiceNumber);
    expect(new Set(numbers).size).toBe(3);
    for (const n of numbers) expect(n).toMatch(/^SINV-\d{6}-\d{5,}$/);
    // Each tenant sees only its own invoice.
    for (const [ctx, res] of [[a, lists[0]], [b, lists[1]], [c, lists[2]]] as const) {
      expect((res.body.data as { invoiceNumber: string }[]).map((i) => i.invoiceNumber)).toEqual(invoices.filter((i) => i.companyId === ctx.companyId).map((i) => i.invoiceNumber));
    }
    // Opening the page again issues nothing new.
    await authed(app, a.token).get('/api/v1/billing/invoices').expect(200);
    expect(await TenantContext.runWithSystemAccess(() => prisma.subscriptionInvoice.count({ where: { companyId: a.companyId } }))).toBe(1);
  });
});
