import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const BASIC = `Basic ${Buffer.from('ck_e2e_key:cs_e2e_secret').toString('base64')}`;
type Order = { id: number; status: string; body: Record<string, any> };

/**
 * A fake WooCommerce store: orders made by POST /orders and moved on by POST /orders/:id, listed by
 * GET /orders as WooCommerce lists them (here with no created_via filter, as before 9.9).
 */
function fakeStore() {
  const orders: Order[] = [];
  const requests: string[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const view = (o: Order) => ({ id: o.id, number: String(o.id), status: o.status, total: '100.00', payment_method: o.body.payment_method, created_via: 'rest-api', meta_data: o.body.meta_data });
  const fetch = jest.fn(async (url: URL, init: { method: string; headers: Record<string, string>; body?: string }) => {
    if (init.headers.Authorization !== BASIC) return json(401, { code: 'woocommerce_rest_authentication_error', message: 'Invalid signature.', data: { status: 401 } });
    const u = new URL(String(url));
    const path = u.pathname.replace('/wp-json/wc/v3', '');
    requests.push(`${init.method} ${path}`);
    const body = init.body ? (JSON.parse(init.body) as Record<string, any>) : {};
    if (path === '/orders' && init.method === 'GET') return new Response(JSON.stringify(orders.map(view)), { status: 200, headers: { 'X-WP-TotalPages': '1' } });
    if (path === '/orders' && init.method === 'POST') {
      const order = { id: 7001 + orders.length, status: body.status, body };
      orders.push(order);
      return json(201, view(order));
    }
    const one = /^\/orders\/(\d+)$/.exec(path);
    if (one && init.method === 'POST') {
      const order = orders.find((o) => o.id === Number(one[1]))!;
      order.status = body.status;
      return json(200, view(order));
    }
    return json(404, { code: 'rest_no_route', message: 'No route was found matching the URL and request method.', data: { status: 404 } });
  });
  return { fetch, orders, requests };
}

/**
 * Invoices out to WooCommerce (#195): each issued invoice becomes an order once, on hold until it is
 * paid and completed when it is, with no email to the customer; and the order import never brings
 * it back, whatever the store's WooCommerce version says created it.
 */
describe('WooCommerce invoices out (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `w3:${randomBytes(32).toString('base64')}`;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'shop.acme-e2e.com';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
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

  it('sends each issued invoice to WooCommerce as an order once, completes it when paid, and never imports it back', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    await TenantContext.run({ companyId: t.companyId, inRLSTx: false, systemAccess: false }, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/WOO_KEY').send({ value: 'ck_e2e_key' }).expect(200);
    await api.put('/api/v1/integrations/secrets/WOO_SECRET').send({ value: 'cs_e2e_secret' }).expect(200);
    await api
      .put('/api/v1/integrations/connections/woo')
      .send({ kind: 'WOOCOMMERCE', baseUrl: 'https://shop.acme-e2e.com', auth: { type: 'woocommerce_api_key', consumerKey: '{{secret:WOO_KEY}}', consumerSecret: '{{secret:WOO_SECRET}}' } })
      .expect(200);
    const store = fakeStore();
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: store.fetch as never };
    try {
      const invoice = unwrap<{ id: string; invoiceNumber: string }>(
        (await api.post('/api/v1/invoices').send({ shopId: t.shopId, customerId: t.customerId, totalValue: 100, dueDate: '2026-12-01' }).expect(201)).body,
      );
      await api.put('/api/v1/integrations/syncs/invoices-out').send({ connection: 'woo', entity: 'invoice', intervalMinutes: 15, startFrom: 'all', enabled: false }).expect(200);
      await api.patch('/api/v1/integrations/syncs/invoices-out').send({ enabled: true }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);

      // One order, on hold for payment: one fee for the invoice's amount, its id in the meta, no email to write to.
      expect(store.orders).toHaveLength(1);
      expect(store.orders[0]).toMatchObject({
        status: 'on-hold',
        body: {
          payment_method: 'softdigit-ims',
          created_via: 'softdigit-ims',
          transaction_id: invoice.invoiceNumber,
          fee_lines: [{ name: `Invoice ${invoice.invoiceNumber}`, total: '100.00', tax_status: 'none' }],
          meta_data: expect.arrayContaining([{ key: 'softdigit_ims_invoice', value: invoice.id }]),
        },
      });
      expect(store.orders[0].body.billing).not.toHaveProperty('email');
      const link = await TenantContext.runWithSystemAccess(() => prisma.integrationLink.findFirstOrThrow({ where: { companyId: t.companyId, entity: 'invoice', localId: invoice.id } }));
      expect(link).toMatchObject({ externalId: '7001', detail: { number: '7001', status: 'on-hold' } });

      // Paid in full: the order is completed, and no second order is made.
      await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount: 100, receiptDate: todayDateString(), method: 'CASH' }).expect(201);
      await api.post('/api/v1/integrations/syncs/invoices-out/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      expect(store.orders.map((o) => o.status)).toEqual(['completed']);
      expect(store.requests.filter((r) => r === 'POST /orders')).toHaveLength(1);

      const runs = unwrap<{ items: { status: string; actionType: string; detail: string }[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:invoices-out&take=100').expect(200)).body);
      expect(runs.items.every((r) => r.status === 'SUCCEEDED' && r.actionType === 'woocommerce.invoice.sync')).toBe(true);
      expect(runs.items.map((r) => r.detail)).toContain(`woocommerce: ${invoice.invoiceNumber}: #7001 is in WooCommerce, completed it (paid)`);

      // The order import reads the store: its own order (created_via "rest-api", as before 9.9) is skipped by its payment method.
      store.fetch.mockImplementationOnce(async () =>
        new Response(
          JSON.stringify([
            {
              id: 7001,
              number: '7001',
              status: 'completed',
              created_via: 'rest-api',
              payment_method: 'softdigit-ims',
              currency: 'INR',
              date_created_gmt: '2026-11-09T08:00:00',
              date_modified_gmt: '2026-11-09T08:00:00',
              customer_id: 0,
              billing: { first_name: 'x' },
              line_items: [{ sku: 'ANY', name: 'x', quantity: 1, total: '100.00', total_tax: '0.00' }],
            },
          ]),
          { status: 200, headers: { 'X-WP-TotalPages': '1' } },
        ),
      );
      await api.put('/api/v1/integrations/syncs/orders-in').send({ connection: 'woo', entity: 'order', intervalMinutes: 15, startFrom: 'all', options: { shopId: t.shopId } }).expect(200);
      await api.post('/api/v1/integrations/syncs/orders-in/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      const imports = unwrap<{ items: { detail: string }[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:orders-in&take=10').expect(200)).body).items;
      expect(imports[0].detail).toBe('woocommerce: no new orders; skipped #7001 (made by SoftdigitIMS)');
    } finally {
      svc.deps = {};
    }
  });
});
