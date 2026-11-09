import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type FakeOrder = { id: number; modified: string; sku: string; quantity: number; total: string; tax: string; email: string; status?: string; createdVia?: string };

const BASIC = `Basic ${Buffer.from('ck_e2e_key:cs_e2e_secret').toString('base64')}`;

/**
 * A fake WooCommerce store that answers GET /orders as WooCommerce does: sale statuses only,
 * modified strictly after modified_after (read as UTC with dates_are_gmt), oldest change first.
 */
function fakeStore(orders: FakeOrder[]) {
  const queries: Record<string, string>[] = [];
  const fetch = jest.fn(async (url: URL, init: { method: string; headers: Record<string, string> }) => {
    if (init.headers.Authorization !== BASIC) return new Response(JSON.stringify({ code: 'woocommerce_rest_authentication_error', message: 'Invalid signature.', data: { status: 401 } }), { status: 401 });
    const params = Object.fromEntries(new URL(String(url)).searchParams);
    queries.push(params);
    const statuses = (params.status ?? '').split(',');
    const after = params.modified_after ? new Date(`${params.modified_after}Z`) : null;
    const due = orders
      .filter((o) => statuses.includes(o.status ?? 'processing') && (!after || new Date(`${o.modified}Z`) > after))
      .sort((a, b) => a.modified.localeCompare(b.modified));
    const perPage = Number(params.per_page);
    const page = Number(params.page ?? 1);
    const body = due.slice((page - 1) * perPage, page * perPage).map((o) => ({
      id: o.id,
      number: String(o.id),
      status: o.status ?? 'processing',
      created_via: o.createdVia ?? 'checkout',
      currency: 'INR',
      date_created_gmt: o.modified,
      date_modified_gmt: o.modified,
      customer_id: 0,
      billing: { first_name: 'Asha', last_name: 'Rao', company: '', email: o.email, phone: '' },
      line_items: [{ sku: o.sku, name: 'Widget', quantity: o.quantity, total: o.total, total_tax: o.tax }],
    }));
    return new Response(JSON.stringify(body), { status: 200, headers: { 'X-WP-Total': String(due.length), 'X-WP-TotalPages': String(Math.max(1, Math.ceil(due.length / perPage))) } });
  });
  return { fetch, queries };
}

/**
 * Orders in from WooCommerce (#195): each new sale becomes a sales order in the
 * mapped shop once, through the outbox, the connector runner and the sales order
 * rules; an order with an unknown SKU waits until the product exists, and the
 * orders SoftdigitIMS made in the store are never brought back.
 */
describe('WooCommerce orders in (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `w1:${randomBytes(32).toString('base64')}`;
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

  // As if a day had passed: the import is due whatever a background tick did first.
  const dispatch = () => app.get(IntegrationSyncDispatcher).dispatchDue(new Date(Date.now() + 24 * 3600_000));
  const salesOrders = (companyId: string) =>
    TenantContext.runWithSystemAccess(() =>
      prisma.salesOrderHeader.findMany({
        where: { shop: { companyId }, remarks: { startsWith: 'WooCommerce order' } },
        orderBy: { createdAt: 'asc' },
        include: { items: true, customer: { select: { customerCode: true, email: true } } },
      }),
    );

  it('makes each new WooCommerce sale a sales order once, skips its own orders, and waits on an unknown SKU until the product exists', async () => {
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
    const code = (await TenantContext.runWithSystemAccess(() => prisma.product.findUniqueOrThrow({ where: { id: t.productId }, select: { productCode: true } }))).productCode;
    const newCode = `WOONEW-${Date.now()}`.slice(0, 40);
    const store = fakeStore([
      { id: 501, modified: '2026-11-09T08:00:00', sku: code, quantity: 2, total: '39.98', tax: '7.20', email: 'Asha@Example.com' },
      { id: 502, modified: '2026-11-09T08:01:00', sku: code, quantity: 1, total: '19.99', tax: '3.60', email: 'asha@example.com', createdVia: 'softdigit-ims' },
      { id: 503, modified: '2026-11-09T08:01:30', sku: code, quantity: 1, total: '19.99', tax: '3.60', email: 'asha@example.com', status: 'pending' },
      { id: 504, modified: '2026-11-09T08:02:00', sku: newCode, quantity: 3, total: '15.00', tax: '2.70', email: 'asha@example.com' },
    ]);
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: store.fetch as never };
    try {
      // An order sync of a WooCommerce connection, into a named shop.
      const refused = await api.put('/api/v1/integrations/syncs/woo-customers').send({ connection: 'woo', entity: 'customer', intervalMinutes: 15 });
      expect(refused.status).toBe(400);
      expect(refused.body.error).toMatchObject({ code: 'BAD_SYNC', message: 'entity must be one of product, stock, order, invoice for a WOOCOMMERCE connection' });
      await api
        .put('/api/v1/integrations/syncs/woo-orders')
        .send({ connection: 'woo', entity: 'order', intervalMinutes: 15, startFrom: 'all', enabled: false, options: { shopId: t.shopId } })
        .expect(200);
      await api.patch('/api/v1/integrations/syncs/woo-orders').send({ enabled: true }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);

      // #501 is imported; #502 is SoftdigitIMS's own; #503 is not paid (not asked for); #504 waits for its product.
      let made = await salesOrders(t.companyId);
      expect(made.map((so) => so.remarks)).toEqual(['WooCommerce order #501']);
      expect(made[0]).toMatchObject({ customer: { customerCode: 'WOO-WOO-O501', email: 'asha@example.com' } });
      expect(made[0].items.map((i) => ({ productId: i.productId, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice), taxRate: Number(i.taxRate) }))).toEqual([
        { productId: t.productId, quantity: 2, unitPrice: 19.99, taxRate: 0.18 },
      ]);
      expect(store.queries[0]).toMatchObject({ status: 'on-hold,processing,completed', orderby: 'modified', order: 'asc' });
      expect(store.queries[0]).not.toHaveProperty('modified_after');
      const runs = () => api.get('/api/v1/integrations/executions?workflowKey=sync:woo-orders&take=100').expect(200);
      expect(unwrap<{ items: { status: string; actionType: string; connection: string; detail: string }[] }>((await runs()).body).items[0]).toMatchObject({
        status: 'FAILED',
        actionType: 'woocommerce.orders.import',
        connection: 'woo',
        detail: expect.stringMatching(new RegExp(`imported 1 order\\(s\\): #501 → .*; skipped #502 \\(made by SoftdigitIMS\\); stopped at #504: SKU ${newCode} is not a product of this shop`)),
      });
      // The cursor stays before #504.
      expect((await TenantContext.runWithSystemAccess(() => prisma.integrationSync.findFirstOrThrow({ where: { companyId: t.companyId, name: 'woo-orders' } }))).cursorAt).toEqual(
        new Date('2026-11-09T08:01:00Z'),
      );

      // Once the product exists in the shop, the next run reads from a second before the cursor and imports #504; #501 is not made again.
      await api.post('/api/v1/products').send({ productCode: newCode, description: 'New widget', uom: 'PCS', category: 'e2e', purchasePrice: 2, sellingPrice: 5, plants: [{ shopId: t.shopId, openingStock: 0 }] }).expect(201);
      await api.post('/api/v1/integrations/syncs/woo-orders/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      made = await salesOrders(t.companyId);
      expect(made.map((so) => so.remarks)).toEqual(['WooCommerce order #501', 'WooCommerce order #504']);
      // The same customer, found by email.
      expect(made[1].customerId).toBe(made[0].customerId);
      expect(store.queries.at(-1)).toMatchObject({ modified_after: '2026-11-09T08:00:59', dates_are_gmt: 'true' });

      // Nothing new: another run makes nothing.
      await api.post('/api/v1/integrations/syncs/woo-orders/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      expect(await salesOrders(t.companyId)).toHaveLength(2);
      const links = await TenantContext.runWithSystemAccess(() => prisma.integrationLink.findMany({ where: { companyId: t.companyId, entity: 'woocommerce-order' }, orderBy: { createdAt: 'asc' } }));
      expect(links.map((l) => [l.externalId, l.localId])).toEqual([
        ['501', made[0].id],
        ['504', made[1].id],
      ]);
    } finally {
      svc.deps = {};
    }
  });
});
