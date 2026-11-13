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

type FakeOrder = { id: string; name: string; updatedAt: string; sku: string; quantity: number; price: string; email: string | null; test?: boolean };

/** A fake store that answers the orders query from `orders`, filtered by the cursor and oldest change first. */
function fakeStore(orders: FakeOrder[]) {
  const queries: (string | null)[] = [];
  const fetch = jest.fn(async (_url: URL, init: { headers: Record<string, string>; body: string }) => {
    if (init.headers['X-Shopify-Access-Token'] !== 'shpat_e2e_token') return new Response('{}', { status: 401 });
    const { variables } = JSON.parse(init.body) as { variables: { first: number; query: string | null } };
    queries.push(variables.query);
    const since = variables.query ? new Date(/'(.*)'/.exec(variables.query)![1]) : null;
    const due = orders.filter((o) => !since || new Date(o.updatedAt) >= since).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    const nodes = due.slice(0, variables.first).map((o) => ({
      id: o.id,
      name: o.name,
      createdAt: o.updatedAt,
      updatedAt: o.updatedAt,
      cancelledAt: null,
      test: o.test ?? false,
      email: o.email,
      phone: null,
      currencyCode: 'INR',
      taxesIncluded: false,
      tags: [],
      customer: o.email ? { id: 'gid://shopify/Customer/4242', email: o.email, firstName: 'Asha', lastName: 'Rao', phone: null } : null,
      lineItems: {
        nodes: [{ sku: o.sku, title: 'Widget', currentQuantity: o.quantity, discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: o.price } }, taxLines: [{ rate: 0.18 }] }],
        pageInfo: { hasNextPage: false },
      },
    }));
    return new Response(JSON.stringify({ data: { orders: { nodes, pageInfo: { hasNextPage: due.length > variables.first } } } }), { status: 200 });
  });
  return { fetch, queries };
}

/**
 * Orders in from Shopify (#195): each new order becomes a sales order in the
 * mapped shop once, through the outbox, the connector runner and the sales
 * order rules, and an order with an unknown SKU waits until the product exists.
 */
describe('Shopify orders in (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `o1:${randomBytes(32).toString('base64')}`;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = '*.myshopify.com';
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
        where: { shop: { companyId }, remarks: { startsWith: 'Shopify order' } },
        orderBy: { createdAt: 'asc' },
        include: { items: true, customer: { select: { customerCode: true, email: true } } },
      }),
    );

  it('makes each new Shopify order a sales order once, and waits on an unknown SKU until the product exists', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    await TenantContext.run({ companyId: t.companyId, inRLSTx: false, systemAccess: false }, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/SHOPIFY_TOKEN').send({ value: 'shpat_e2e_token' }).expect(200);
    await api.put('/api/v1/integrations/connections/store').send({ kind: 'SHOPIFY', baseUrl: 'https://acme-e2e.myshopify.com', headers: { 'X-Shopify-Access-Token': '{{secret:SHOPIFY_TOKEN}}' } }).expect(200);
    const code = (await TenantContext.runWithSystemAccess(() => prisma.product.findUniqueOrThrow({ where: { id: t.productId }, select: { productCode: true } }))).productCode;
    const newCode = `SHOPNEW-${Date.now()}`.slice(0, 40);
    const orders: FakeOrder[] = [
      { id: 'gid://shopify/Order/9001', name: '#9001', updatedAt: '2026-11-09T08:00:00Z', sku: code, quantity: 2, price: '19.99', email: 'asha@example.com' },
      { id: 'gid://shopify/Order/9002', name: '#9002', updatedAt: '2026-11-09T08:01:00Z', sku: code, quantity: 1, price: '19.99', email: null, test: true },
      { id: 'gid://shopify/Order/9003', name: '#9003', updatedAt: '2026-11-09T08:02:00Z', sku: newCode, quantity: 3, price: '5.00', email: 'asha@example.com' },
    ];
    const store = fakeStore(orders);
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '23.227.38.65', family: 4 }], fetch: store.fetch as never };
    try {
      // An order sync names the shop its sales orders are made in.
      const refused = await api.put('/api/v1/integrations/syncs/orders').send({ connection: 'store', entity: 'order', intervalMinutes: 15 });
      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe('BAD_SYNC');
      await api
        .put('/api/v1/integrations/syncs/orders')
        .send({ connection: 'store', entity: 'order', intervalMinutes: 15, startFrom: 'all', enabled: false, options: { shopId: t.shopId } })
        .expect(200);
      await api.patch('/api/v1/integrations/syncs/orders').send({ enabled: true }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);

      // #9001 is imported; #9002 is a test order; #9003 waits for its product.
      let made = await salesOrders(t.companyId);
      expect(made.map((so) => so.remarks)).toEqual(['Shopify order #9001']);
      expect(made[0]).toMatchObject({ customer: { customerCode: 'SHOPIFY-4242', email: 'asha@example.com' } });
      expect(made[0].items.map((i) => ({ productId: i.productId, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice), taxRate: Number(i.taxRate) }))).toEqual([
        { productId: t.productId, quantity: 2, unitPrice: 19.99, taxRate: 0.18 },
      ]);
      const runs = () => api.get('/api/v1/integrations/executions?workflowKey=sync:orders&take=100').expect(200);
      expect(unwrap<{ items: { status: string; detail: string }[] }>((await runs()).body).items[0]).toMatchObject({
        status: 'FAILED',
        detail: expect.stringMatching(new RegExp(`imported 1 order\\(s\\): #9001 → .*; skipped #9002 \\(a test order\\); stopped at #9003: SKU ${newCode} is not a product of this shop`)),
      });
      // The cursor stays before #9003.
      expect((await TenantContext.runWithSystemAccess(() => prisma.integrationSync.findFirstOrThrow({ where: { companyId: t.companyId, name: 'orders' } }))).cursorAt).toEqual(
        new Date('2026-11-09T08:01:00Z'),
      );

      // Once the product exists in the shop, the next run imports #9003, and #9001 is not made again.
      await api.post('/api/v1/products').send({ productCode: newCode, description: 'New widget', uom: 'PCS', category: 'e2e', purchasePrice: 2, sellingPrice: 5, plants: [{ shopId: t.shopId, openingStock: 0 }] }).expect(201);
      await api.post('/api/v1/integrations/syncs/orders/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      made = await salesOrders(t.companyId);
      expect(made.map((so) => so.remarks)).toEqual(['Shopify order #9001', 'Shopify order #9003']);
      // The same customer, found by email.
      expect(made[1].customerId).toBe(made[0].customerId);
      expect(store.queries.at(-1)).toBe("updated_at:>='2026-11-09T08:01:00.000Z'");

      // Nothing new: another run makes nothing.
      await api.post('/api/v1/integrations/syncs/orders/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      expect(await salesOrders(t.companyId)).toHaveLength(2);
      const links = await TenantContext.runWithSystemAccess(() => prisma.integrationLink.findMany({ where: { companyId: t.companyId, entity: 'shopify-order' }, orderBy: { createdAt: 'asc' } }));
      expect(links.map((l) => [l.externalId, l.localId])).toEqual([
        ['gid://shopify/Order/9001', made[0].id],
        ['gid://shopify/Order/9003', made[1].id],
      ]);
    } finally {
      svc.deps = {};
    }
  });
});
