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

const LOCATION = 'gid://shopify/Location/7001';
type Variant = { id: string; productId: string; inventoryItemId: string; sku: string | null; price?: string };

/**
 * A fake Shopify store: productSet makes a product with one standalone
 * variant, a variant update sets its SKU and price, and on-hand counts are
 * kept by inventory item and location. It answers the documents the adapter
 * sends, by operation name, and records each operation.
 */
function fakeStore() {
  const variants = new Map<string, Variant>();
  const handles = new Map<string, string>();
  const drafts = new Set<string>();
  const onHand = new Map<string, number>();
  const active = new Set<string>();
  const ops: string[] = [];
  let n = 0;
  const answer = (op: string, v: Record<string, any>): unknown => {
    switch (op) {
      case 'VariantsBySku': {
        const sku = /^sku:"(.*)"$/.exec(v.query)![1];
        const found = [...variants.values()].filter((x) => x.sku === sku);
        return { productVariants: { nodes: found.map((x) => ({ id: x.id, sku: x.sku, product: { id: x.productId }, inventoryItem: { id: x.inventoryItemId } })) } };
      }
      case 'UpsertDraftProduct': {
        const handle = v.identifier.handle as string;
        if (!handles.has(handle)) {
          n += 1;
          const productId = `gid://shopify/Product/${n}`;
          handles.set(handle, productId);
          if (v.input.status === 'DRAFT') drafts.add(productId);
          variants.set(`gid://shopify/ProductVariant/${n}`, { id: `gid://shopify/ProductVariant/${n}`, productId, inventoryItemId: `gid://shopify/InventoryItem/${n}`, sku: null });
        }
        const productId = handles.get(handle)!;
        const nodes = [...variants.values()].filter((x) => x.productId === productId).map((x) => ({ id: x.id, inventoryItem: { id: x.inventoryItemId } }));
        return { productSet: { product: { id: productId, variants: { nodes } }, userErrors: [] } };
      }
      case 'UpdateVariant': {
        const [update] = v.variants;
        const variant = variants.get(update.id);
        if (!variant) return { productVariantsBulkUpdate: { userErrors: [{ code: 'PRODUCT_VARIANT_DOES_NOT_EXIST', message: 'Product variant does not exist' }] } };
        Object.assign(variant, { sku: update.inventoryItem.sku, price: update.price });
        return { productVariantsBulkUpdate: { userErrors: [] } };
      }
      case 'SetOnHand': {
        const [q] = v.input.quantities;
        onHand.set(`${q.inventoryItemId}@${q.locationId}`, q.quantity);
        return { inventorySetQuantities: { userErrors: [] } };
      }
      case 'Activate':
        active.add(`${v.inventoryItemId}@${v.locationId}`);
        return { inventoryActivate: { userErrors: [] } };
      case 'Locations':
        return { locations: { nodes: [{ id: LOCATION, name: 'Main warehouse' }] } };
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
  const bySku = (sku: string) => [...variants.values()].find((x) => x.sku === sku);
  return { fetch, variants, drafts, onHand, active, ops, bySku };
}

/**
 * Shopify products and stock levels out (#195): each product goes to the store
 * once, as a draft or linked by SKU, and its stock in the mapped shop becomes
 * the on-hand count at the mapped location, through the outbox and the
 * connector runner.
 */
describe('Shopify product and stock syncs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `s1:${randomBytes(32).toString('base64')}`;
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
  const codeOf = async (res: Promise<{ status: number; body: { error?: { code?: string } } }>) => {
    const r = await res;
    expect(r.status).toBe(400);
    return r.body.error?.code;
  };

  it('creates each product in Shopify as a draft, sets its stock at the mapped location, and keeps price and stock in step', async () => {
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
      // The store's locations, to map a shop to one.
      expect(unwrap((await api.get('/api/v1/integrations/connections/store/locations').expect(200)).body)).toEqual([{ id: LOCATION, name: 'Main warehouse' }]);

      // What a Shopify sync takes.
      const sync = (name: string, body: Record<string, unknown>) => api.put(`/api/v1/integrations/syncs/${name}`).send({ connection: 'store', intervalMinutes: 15, ...body });
      expect(await codeOf(sync('x1', { entity: 'stock' }))).toBe('BAD_SYNC');
      expect(await codeOf(sync('x2', { entity: 'stock', options: { shopId: t.shopId, locationId: '7001' } }))).toBe('BAD_SYNC');
      expect(await codeOf(sync('x3', { entity: 'stock', options: { shopId: randomUUID(), locationId: LOCATION } }))).toBe('BAD_SYNC');
      expect(await codeOf(sync('x4', { entity: 'product', path: '/products' }))).toBe('BAD_SYNC');
      expect(await codeOf(sync('x5', { entity: 'product', options: { shopId: t.shopId, locationId: LOCATION } }))).toBe('BAD_SYNC');
      expect(await codeOf(sync('x6', { entity: 'customer' }))).toBe('BAD_SYNC');

      await receive(t, t.productId, 10);
      // From every record; created disabled, so no background tick runs them before the test does.
      await sync('catalog', { entity: 'product', startFrom: 'all', enabled: false }).expect(200);
      const stockSync = unwrap<{ options: unknown }>((await sync('stock', { entity: 'stock', startFrom: 'all', enabled: false, options: { shopId: t.shopId, locationId: LOCATION } }).expect(200)).body);
      expect(stockSync.options).toEqual({ shopId: t.shopId, locationId: LOCATION });
      await api.patch('/api/v1/integrations/syncs/catalog').send({ enabled: true }).expect(200);

      // 1. Products: the fixture's product is created as a draft with its SKU and price.
      await dispatch();
      await settleRelay(app, t.companyId);
      const product = await TenantContext.runWithSystemAccess(() => prisma.product.findUniqueOrThrow({ where: { id: t.productId }, select: { productCode: true } }));
      const variant = store.bySku(product.productCode)!;
      expect(variant).toMatchObject({ price: '19.99' });
      expect(store.drafts.has(variant.productId)).toBe(true);
      const link = await TenantContext.runWithSystemAccess(() => prisma.integrationLink.findFirstOrThrow({ where: { localId: t.productId } }));
      expect(link).toMatchObject({ companyId: t.companyId, entity: 'product', externalId: variant.id, detail: { productId: variant.productId, inventoryItemId: variant.inventoryItemId } });

      // 2. Stock: the shop's 10 become the on-hand count at the location, and the item is activated there.
      await api.patch('/api/v1/integrations/syncs/stock').send({ enabled: true }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      expect(store.onHand.get(`${variant.inventoryItemId}@${LOCATION}`)).toBe(10);
      expect(store.active.has(`${variant.inventoryItemId}@${LOCATION}`)).toBe(true);

      // 3. A new product is created and gets its stock at once, without waiting for the stock sync.
      const second = unwrap<{ id: string }>(
        (
          await api
            .post('/api/v1/products')
            .send({ productCode: `SHOP-${Date.now()}`.slice(0, 40), description: 'Second widget', uom: 'PCS', category: 'e2e', purchasePrice: 5, sellingPrice: 9.5, plants: [{ shopId: t.shopId, openingStock: 0 }] })
            .expect(201)
        ).body,
      );
      await receive(t, second.id, 4);
      await run(t, 'catalog');
      const secondCode = (await TenantContext.runWithSystemAccess(() => prisma.product.findUniqueOrThrow({ where: { id: second.id }, select: { productCode: true } }))).productCode;
      const secondVariant = store.bySku(secondCode)!;
      expect(store.onHand.get(`${secondVariant.inventoryItemId}@${LOCATION}`)).toBe(4);

      // 4. Stock moves: the new count is set; the item is not activated again.
      const activations = store.ops.filter((op) => op === 'Activate').length;
      await receive(t, t.productId, 3);
      await run(t, 'stock');
      expect(store.onHand.get(`${variant.inventoryItemId}@${LOCATION}`)).toBe(13);
      expect(store.ops.filter((op) => op === 'Activate').length).toBe(activations);

      // 5. A price change updates the linked variant, and creates nothing.
      const products = store.variants.size;
      await api.patch(`/api/v1/products/${t.productId}`).send({ sellingPrice: 24.5 }).expect(200);
      await run(t, 'catalog');
      expect(store.bySku(product.productCode)).toMatchObject({ id: variant.id, price: '24.50' });
      expect(store.variants.size).toBe(products);

      // Every run is in the history, under its sync.
      const runs = unwrap<{ items: { status: string; actionType: string; connection: string }[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:catalog&take=100').expect(200)).body);
      expect(runs.items.length).toBeGreaterThanOrEqual(3);
      expect(runs.items.every((r) => r.status === 'SUCCEEDED' && r.actionType === 'shopify.product.sync' && r.connection === 'store')).toBe(true);
    } finally {
      svc.deps = {};
    }
  });
});
