import type { INestApplication } from '@nestjs/common';
import { loadTemplateFields } from '../src/common/workflow-engine/plugins/template-fields';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const ROOTS = new Set(['invoice', 'customer'] as const);

/**
 * Webhook field mapping (#195): a body template's fields come from the run's
 * own invoice and customer, read within its company only; unknown fields are
 * refused when the workflow is saved.
 */
describe('Webhook body templates (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    adminToken = (await login(app)).accessToken;
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    await app.close();
  });

  const asTenant = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  it("fills a body from the run's own invoice and customer, and nothing of another company's", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const invoice = unwrap<{ id: string; invoiceNumber: string }>(
      (await authed(app, a.token).post('/api/v1/invoices').send({ shopId: a.shopId, customerId: a.customerId, totalValue: 250, dueDate: '2026-12-01' }).expect(201)).body,
    );
    const customer = await asTenant(a.companyId, () => prisma.customer.findUniqueOrThrow({ where: { id: a.customerId }, select: { customerName: true } }));

    const fields = await asTenant(a.companyId, () => loadTemplateFields(prisma, { companyId: a.companyId, invoiceId: invoice.id, workflowKey: 'invoice-dunning' }, ROOTS));
    expect(fields).toMatchObject({
      'invoice.number': invoice.invoiceNumber,
      'invoice.total': 250,
      'invoice.balance': 250,
      'invoice.dueDate': '2026-12-01',
      'customer.name': customer.customerName,
      'workflow.key': 'invoice-dunning',
    });

    // Another company's run sees neither, under its own context or naming A's company.
    const asB = await asTenant(b.companyId, () => loadTemplateFields(prisma, { companyId: b.companyId, invoiceId: invoice.id, customerId: a.customerId }, ROOTS));
    expect(asB['invoice.number']).toBeUndefined();
    expect(asB['customer.name']).toBeUndefined();
    const mismatched = await asTenant(b.companyId, () => loadTemplateFields(prisma, { companyId: a.companyId, invoiceId: invoice.id }, ROOTS));
    expect(mismatched['invoice.number']).toBeUndefined();
  });

  it('lists the fields a template may use, and refuses a workflow that names another', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const admin = authed(app, adminToken);
    const catalog = unwrap<{ field: string; description: string }[]>((await admin.get(`/api/v1/platform/tenants/${t.companyId}/workflows/fields`).expect(200)).body);
    expect(catalog).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'invoice.balance' }), expect.objectContaining({ field: 'customer.taxId' })]));
    await authed(app, t.token).get(`/api/v1/platform/tenants/${t.companyId}/workflows/fields`).expect(403);

    const graph = (body: Record<string, unknown>) => ({
      key: `e2e-body-${Date.now()}`,
      name: 'Tell the ERP',
      nodes: [
        { key: 'start', kind: 'ENTRY' },
        { key: 'tell', kind: 'ACTION', action: { type: 'webhook', params: { url: 'https://hooks.example.com/in', body } } },
        { key: 'end', kind: 'TERMINAL', terminalReason: 'told' },
      ],
      edges: [{ from: 'start', to: 'tell' }, { from: 'tell', to: 'end' }],
    });
    const refused = await admin.post(`/api/v1/platform/tenants/${t.companyId}/workflows`).send(graph({ amount: '{{invoice.amount}}' }));
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('UNKNOWN_FIELD');
    await admin.post(`/api/v1/platform/tenants/${t.companyId}/workflows`).send(graph({ number: '{{invoice.number}}', amount: '{{invoice.balance}}' })).expect(201);
  });
});
