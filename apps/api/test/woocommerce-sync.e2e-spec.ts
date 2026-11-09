import { randomBytes, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const BASIC = `Basic ${Buffer.from('ck_e2e_key:cs_e2e_secret').toString('base64')}`;
type Product = { id: number; sku: string; name: string; status: string; regular_price: string; manage_stock: boolean; stock_quantity: number | null };
type Order = { id: number; modified: string; sku: string; quantity: number };

/**
 * A fake WooCommerce store: products by id, found by SKU (WooCommerce refuses a second product with
 * one), updated by POST, and orders read by change time. It records each request.
 */
function fakeStore() {
  const products = new Map<number, Product>();
  const orders: Order[] = [];
  const requests: string[] = [];
  let next = 100;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = jest.fn(async (url: URL, init: { method: string; headers: Record<string, string>; body?: string }) => {
    if (init.headers.Authorization !== BASIC) return json(401, { code: 'woocommerce_rest_authentication_error', message: 'Invalid signature.', data: { status: 401 } });
    const u = new URL(String(url));
    const path = u.pathname.replace('/wp-json/wc/v3', '');
    requests.push(`${init.method} ${path}`);
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (path === '/products' && init.method === 'GET') {
      const sku = (u.searchParams.get('sku') ?? '').toLowerCase();
      return json(200, [...products.values()].filter((p) => p.sku.toLowerCase() === sku).map((p) => ({ id: p.id, type: 'simple', parent_id: 0, sku: p.sku, status: p.status })));
    }
    if (path === '/products' && init.method === 'POST') {
      if ([...products.values()].some((p) => p.sku.toLowerCase() === String(body.sku).toLowerCase())) return json(400, { code: 'product_invalid_sku', message: 'Invalid or duplicated SKU.', data: { status: 400 } });
      const product: Product = { id: (next += 1), sku: String(body.sku), name: String(body.name), status: String(body.status), regular_price: String(body.regular_price), manage_stock: Boolean(body.manage_stock), stock_quantity: Number(body.stock_quantity) };
      products.set(product.id, product);
      return json(201, product);
    }
    const one = /^\/products\/(\d+)$/.exec(path);
    if (one && init.method === 'POST') {
      const product = products.get(Number(one[1]));
      if (!product) return json(400, { code: 'woocommerce_rest_product_invalid_id', message: 'Invalid ID.', data: { status: 400 } });
      Object.assign(product, body);
      return json(200, product);
    }
    if (path === '/orders' && init.method === 'GET') {
      const after = u.searchParams.get('modified_after');
      const due = orders.filter((o) => !after || new Date(`${o.modified}Z`) > new Date(`${after}Z`));
      return new Response(
        JSON.stringify(
          due.map((o) => ({
            id: o.id,
            number: String(o.id),
            status: 'processing',
            created_via: 'checkout',
            currency: 'INR',
            date_created_gmt: o.modified,
            date_modified_gmt: o.modified,
            customer_id: 0,
            billing: { first_name: 'Asha', last_name: 'Rao', email: 'asha@example.com', phone: '' },
            line_items: [{ sku: o.sku, name: 'Widget', quantity: o.quantity, total: (o.quantity * 19.99).toFixed(2), total_tax: '0.00' }],
          })),
        ),
        { status: 200, headers: { 'X-WP-TotalPages': '1' } },
      );
    }
    return json(404, { code: 'rest_no_route', message: 'No route was found matching the URL and request method.', data: { status: 404 } });
  });
  const bySku = (sku: string) => [...products.values()].find((p) => p.sku === sku);
  return { fetch, products, orders, requests, bySku };
}

/**
 * WooCommerce products and stock levels out (#195): each product goes to the store once, as a
 * draft or linked by SKU, and the store gets what it may sell: the shop's stock, less what open
 * sales orders imported from the store still hold, so a push never hands back what a web order took.
 */
describe('WooCommerce product and stock syncs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `w2:${randomBytes(32).toString('base64')}`;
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

  // As if a day had passed, so every change has settled.
  const dispatch = () => app.get(IntegrationSyncDispatcher).dispatchDue(new Date(Date.now() + 24 * 3600_000));
  const receive = async (t: WorkflowContext, productId: string, quantity: number) => {
    const api = authed(app, t.token);
    const gr = unwrap<{ id: string }>(
      (
        await api
          .post('/api/v1/goods-receipts')
          .send({ grDate: todayDateString(), shopId: t.shopId, supplierName: 'E2E Supplier', items: [grLineItem({ productId, storageLocationId: t.storageLocationId, quantity, purchaseRate: 10 })] })
          .expect(201)
      ).body,
    );
    await api.post(`/api/v1/goods-receipts/${gr.id}/post`).expect(201);
  };
  const run = async (t: WorkflowContext, name: string) => {
    await authed(app, t.token).post(`/api/v1/integrations/syncs/${name}/run`).expect(200);
    await dispatch();
    await settleRelay(app, t.companyId);
  };

  it('creates each product as a draft, sets what the store may sell, and never hands back what a web order took', async () => {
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
      // What a WooCommerce sync takes: a stock sync names only its shop, and a store takes one.
      const sync = (name: string, body: Record<string, unknown>) => api.put(`/api/v1/integrations/syncs/${name}`).send({ connection: 'woo', intervalMinutes: 15, ...body });
      const refusal = async (name: string, body: Record<string, unknown>) => {
        const res = await sync(name, body);
        expect(res.status).toBe(400);
        return (res.body as { error: { code: string; message: string } }).error;
      };
      expect(await refusal('x1', { entity: 'stock' })).toMatchObject({ code: 'BAD_SYNC', message: expect.stringMatching(/needs options \{ shopId \}/) });
      expect(await refusal('x2', { entity: 'stock', options: { shopId: t.shopId, locationId: 'gid://shopify/Location/1' } })).toMatchObject({ message: 'options has no setting locationId' });
      expect((await refusal('x3', { entity: 'stock', options: { shopId: randomUUID() } })).code).toBe('BAD_SYNC');
      expect((await refusal('x4', { entity: 'product', options: { shopId: t.shopId } })).code).toBe('BAD_SYNC');

      await receive(t, t.productId, 10);
      // From every record; created disabled, so no background tick runs them before the test does.
      await sync('catalog', { entity: 'product', startFrom: 'all', enabled: false }).expect(200);
      await sync('stock', { entity: 'stock', startFrom: 'all', enabled: false, options: { shopId: t.shopId } }).expect(200);
      expect(await refusal('stock-2', { entity: 'stock', options: { shopId: t.shopId } })).toMatchObject({ message: expect.stringMatching(/one stock count per product, and sync stock already sends/) });
      await api.patch('/api/v1/integrations/syncs/catalog').send({ enabled: true }).expect(200);

      // 1. Products: the fixture's product is made as a draft with its SKU and price.
      await dispatch();
      await settleRelay(app, t.companyId);
      const code = (await TenantContext.runWithSystemAccess(() => prisma.product.findUniqueOrThrow({ where: { id: t.productId }, select: { productCode: true } }))).productCode;
      const made = store.bySku(code)!;
      expect(made).toMatchObject({ status: 'draft', regular_price: '19.99', manage_stock: true });
      const link = await TenantContext.runWithSystemAccess(() => prisma.integrationLink.findFirstOrThrow({ where: { localId: t.productId, entity: 'product' } }));
      expect(link).toMatchObject({ companyId: t.companyId, externalId: String(made.id), detail: { parentId: null } });

      // 2. Stock: the shop's 10.
      await api.patch('/api/v1/integrations/syncs/stock').send({ enabled: true }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      expect(store.bySku(code)!.stock_quantity).toBe(10);

      // 3. A web order for 3: WooCommerce took them when it was paid. Once it is imported, its open
      //    sales order holds them, and the store is set to 7, not handed back the 10.
      store.orders.push({ id: 901, modified: '2026-11-09T08:00:00', sku: code, quantity: 3 });
      await sync('web-orders', { entity: 'order', startFrom: 'all', options: { shopId: t.shopId } }).expect(200);
      await run(t, 'web-orders');
      expect(store.bySku(code)!.stock_quantity).toBe(7);

      // 4. Two more arrive: 12 in stock, 3 still held.
      await receive(t, t.productId, 2);
      await run(t, 'stock');
      expect(store.bySku(code)!.stock_quantity).toBe(9);

      // 5. The order ships in SoftdigitIMS: the stock goes down by 3 and nothing is held, so the store stays at 9.
      const so = await TenantContext.runWithSystemAccess(() => prisma.salesOrderHeader.findFirstOrThrow({ where: { shop: { companyId: t.companyId }, remarks: { startsWith: 'WooCommerce order #901' } } }));
      await api.post(`/api/v1/sales-orders/${so.id}/confirm`).expect(200);
      await api.post(`/api/v1/sales-orders/${so.id}/fulfill`).expect(200);
      await run(t, 'stock');
      expect(store.bySku(code)!.stock_quantity).toBe(9);

      // 6. A price change goes out, and nothing else of the merchant's is touched.
      await api.patch(`/api/v1/products/${t.productId}`).send({ sellingPrice: 24.5 }).expect(200);
      await run(t, 'catalog');
      expect(store.bySku(code)).toMatchObject({ regular_price: '24.50', name: made.name, status: 'draft' });

      // Nothing returned or recorded holds the key.
      const runs = unwrap<{ items: { detail: string }[] }>((await api.get('/api/v1/integrations/executions?take=100').expect(200)).body).items;
      expect(JSON.stringify(runs)).not.toMatch(/ck_e2e|cs_e2e/);
    } finally {
      svc.deps = {};
    }
  });
});
