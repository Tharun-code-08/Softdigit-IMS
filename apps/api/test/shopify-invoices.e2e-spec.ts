import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/** A fake store: orders made by orderCreate, found by their source identifier, marked paid. */
function fakeStore() {
  const orders: { id: string; name: string; sourceIdentifier: string; financialStatus: string; input: Record<string, unknown> }[] = [];
  const ops: string[] = [];
  const answer = (op: string, v: Record<string, any>): unknown => {
    switch (op) {
      case 'OwnOrder': {
        const source = /source_identifier:"(.*?)"/.exec(v.query)![1];
        const found = orders.filter((o) => o.sourceIdentifier === source);
        return { orders: { nodes: found.map((o) => ({ id: o.id, name: o.name, displayFinancialStatus: o.financialStatus, cancelledAt: null })) } };
      }
      case 'CreateInvoiceOrder': {
        const n = orders.length + 1;
        const made = { id: `gid://shopify/Order/${7000 + n}`, name: `#${7000 + n}`, sourceIdentifier: v.order.sourceIdentifier, financialStatus: v.order.financialStatus, input: v };
        orders.push(made);
        return { orderCreate: { order: { id: made.id, name: made.name, displayFinancialStatus: made.financialStatus }, userErrors: [] } };
      }
      case 'MarkInvoiceOrderPaid': {
        const order = orders.find((o) => o.id === v.input.id)!;
        order.financialStatus = 'PAID';
        return { orderMarkAsPaid: { order: { id: order.id, displayFinancialStatus: 'PAID' }, userErrors: [] } };
      }
      default:
        throw new Error(`unexpected operation ${op}`);
    }
  };
  const fetch = jest.fn(async (_url: URL, init: { headers: Record<string, string>; body: string }) => {
    if (init.headers['X-Shopify-Access-Token'] !== 'shpat_e2e_token') return new Response('{}', { status: 401 });
    const { query, variables } = JSON.parse(init.body) as { query: string; variables: Record<string, unknown> };
    const op = /(?:query|mutation) (\w+)/.exec(query)![1];
    ops.push(op);
    return new Response(JSON.stringify({ data: answer(op, variables) }), { status: 200 });
  });
  return { fetch, orders, ops };
}

/** Invoices out to Shopify (#195): each issued invoice becomes an order once, and is marked paid when paid in full. */
describe('Shopify invoices out (e2e)', () => {
  let app: INestApplication;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `i1:${randomBytes(32).toString('base64')}`;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = '*.myshopify.com';
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of [['WEBHOOK_EGRESS_ALLOWED_HOSTS', saved.hosts], ['SECRET_VAULT_KEYS', saved.keys]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app.close();
  });

  const dispatch = () => app.get(IntegrationSyncDispatcher).dispatchDue(new Date(Date.now() + 24 * 3600_000));

  it('sends each issued invoice to Shopify as an order once, and marks it paid when the invoice is paid', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    await TenantContext.run({ companyId: t.companyId, inRLSTx: false, systemAccess: false }, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/SHOPIFY_TOKEN').send({ value: 'shpat_e2e_token' }).expect(200);
    await api.put('/api/v1/integrations/connections/store').send({ kind: 'SHOPIFY', baseUrl: 'https://acme-e2e.myshopify.com', headers: { 'X-Shopify-Access-Token': '{{secret:SHOPIFY_TOKEN}}' } }).expect(200);
    const store = fakeStore();
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '23.227.38.65', family: 4 }], fetch: store.fetch as never };
    try {
      const invoice = unwrap<{ id: string; invoiceNumber: string }>(
        (await api.post('/api/v1/invoices').send({ shopId: t.shopId, customerId: t.customerId, totalValue: 100, dueDate: '2026-12-01' }).expect(201)).body,
      );
      await api.put('/api/v1/integrations/syncs/invoices-out').send({ connection: 'store', entity: 'invoice', intervalMinutes: 15, startFrom: 'all', enabled: false }).expect(200);
      await api.patch('/api/v1/integrations/syncs/invoices-out').send({ enabled: true }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);

      // One order: fulfilled, no receipt, stock left alone, one line for the invoice's amount.
      const made = store.orders.filter((o) => o.sourceIdentifier === invoice.invoiceNumber);
      expect(made).toHaveLength(1);
      expect(made[0].input).toMatchObject({
        order: {
          sourceIdentifier: invoice.invoiceNumber,
          tags: ['softdigit-ims', 'invoice'],
          financialStatus: 'PENDING',
          fulfillmentStatus: 'FULFILLED',
          lineItems: [{ title: `Invoice ${invoice.invoiceNumber}`, quantity: 1, priceSet: { shopMoney: { amount: '100.00' } } }],
        },
        options: { sendReceipt: false, inventoryBehaviour: 'BYPASS' },
      });

      // Paid in full: the order is marked paid, and no second order is made.
      await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 100, receiptDate: todayDateString(), method: 'CASH' }).expect(201);
      await api.post('/api/v1/integrations/syncs/invoices-out/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      expect(store.orders.filter((o) => o.sourceIdentifier === invoice.invoiceNumber)).toEqual([expect.objectContaining({ financialStatus: 'PAID' })]);
      expect(store.ops.filter((op) => op === 'CreateInvoiceOrder')).toHaveLength(1);

      const runs = unwrap<{ items: { status: string; actionType: string; detail: string }[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:invoices-out&take=100').expect(200)).body);
      expect(runs.items.every((r) => r.status === 'SUCCEEDED' && r.actionType === 'shopify.invoice.sync')).toBe(true);
      expect(runs.items.map((r) => r.detail)).toContain(`shopify: ${invoice.invoiceNumber}: #7001 is in Shopify, marked it paid`);
    } finally {
      svc.deps = {};
    }
  });
});
