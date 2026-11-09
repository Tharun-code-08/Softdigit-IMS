import { Prisma } from '@prisma/client';
import type { WooAccess } from '@/common/integrations/woocommerce/woocommerce-rest';
import type { PrismaService } from '@/prisma/prisma.service';
import { policyFor, runConnector } from './connector-test-kit';
import { availableToSell, restockAfterOrders, WooInventorySyncAction, WooProductSyncAction, wooQuantity } from './woocommerce-actions';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const PRODUCT = '00000000-0000-4000-8000-0000000000b1';
const SHOP = '00000000-0000-4000-8000-0000000000c1';

type Link = { id: string; externalId: string; detail: Record<string, unknown> };
type Sent = { method: string; path: string; query: Record<string, string>; body: Record<string, unknown> | null };
type Reply = { status: number; body: unknown };

/**
 * A fake store that answers each request from a queue (the last reply repeats), and a fake database
 * holding one product, its stock, its link, the connection's stock sync and open sales orders.
 */
function setup(
  opts: {
    replies?: Reply[];
    link?: Link | null;
    active?: boolean;
    stock?: number | null;
    stockSyncShop?: string | null;
    openItems?: { soHeaderId: string; quantity: number; shippedQty: number }[];
    imported?: string[];
    kind?: string;
  } = {},
) {
  const replies = [...(opts.replies ?? [{ status: 200, body: { id: 41, status: 'draft' } }])];
  const sent: Sent[] = [];
  const fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const u = new URL(String(url));
    const { method, body } = init as { method: string; body?: string };
    sent.push({ method, path: u.pathname.replace('/wp-json/wc/v3', ''), query: Object.fromEntries(u.searchParams), body: body ? (JSON.parse(body) as Record<string, unknown>) : null });
    const reply = replies.length > 1 ? replies.shift()! : replies[0];
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
  let link: Link | null = opts.link === undefined ? null : opts.link;
  const prisma = {
    product: {
      findFirst: jest.fn(async () => ({ id: PRODUCT, productCode: 'ELEC-0001', description: 'LED Bulb 9W', sellingPrice: new Prisma.Decimal('199.5'), isActive: opts.active ?? true })),
    },
    integrationLink: {
      findUnique: jest.fn(async () => link),
      upsert: jest.fn(async ({ create }: { create: { externalId: string; detail: Record<string, unknown> } }) => (link ??= { id: 'link-1', externalId: create.externalId, detail: create.detail })),
      deleteMany: jest.fn(async () => {
        link = null;
        return { count: 1 };
      }),
      findMany: jest.fn(async ({ where }: { where: { localId: { in: string[] } } }) => (opts.imported ?? []).filter((id) => where.localId.in.includes(id)).map((localId) => ({ localId }))),
    },
    stockSummary: { findFirst: jest.fn(async () => (opts.stock === null ? null : { currentStock: new Prisma.Decimal(opts.stock ?? 12.75) })) },
    integrationSync: { findFirst: jest.fn(async () => (opts.stockSyncShop ? { options: { shopId: opts.stockSyncShop } } : null)) },
    salesOrderItem: { findMany: jest.fn(async () => (opts.openItems ?? []).map((i) => ({ ...i, quantity: new Prisma.Decimal(i.quantity), shippedQty: new Prisma.Decimal(i.shippedQty) }))) },
  };
  const access: WooAccess = { storeUrl: 'https://shop.acme.test', credentials: async () => ({ key: 'ck_x', secret: 'cs_y' }) };
  const deps = {
    prisma: prisma as unknown as PrismaService,
    connections: async (name: string) => (name === 'woo' ? { id: CONNECTION, kind: opts.kind ?? 'WOOCOMMERCE', baseUrl: access.storeUrl, headers: {}, woocommerce: access } : null),
    policy: policyFor('shop.acme.test'),
    http: () => ({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }),
  };
  return { deps, product: new WooProductSyncAction(deps), inventory: new WooInventorySyncAction(deps), sent, prisma, link: () => link, store: { id: CONNECTION, name: 'woo', access } };
}

const simple = (externalId = '41'): Link => ({ id: 'link-1', externalId, detail: { parentId: null } });
const listed = (...items: Record<string, unknown>[]): Reply => ({ status: 200, body: items });
const ok = (body: Record<string, unknown> = { id: 41, status: 'publish' }): Reply => ({ status: 200, body });
const gone: Reply = { status: 400, body: { code: 'woocommerce_rest_product_invalid_id', message: 'Invalid ID.', data: { status: 400 } } };

describe('WooProductSyncAction', () => {
  it("updates a linked product's regular price and SKU, and nothing else", async () => {
    const t = setup({ link: simple(), replies: [ok()] });
    expect(await runConnector(t.product, { connection: 'woo' }, { productId: PRODUCT })).toEqual({ performed: true, detail: 'woocommerce: updated ELEC-0001 (price 199.50)' });
    expect(t.sent).toEqual([{ method: 'POST', path: '/products/41', query: {}, body: { regular_price: '199.50', sku: 'ELEC-0001' } }]);
  });

  it('links to a variation with its code as SKU, updated under its parent, and sets its stock where the stock sync sends stock', async () => {
    const t = setup({ replies: [listed({ id: 77, type: 'variation', parent_id: 70, sku: 'elec-0001', status: 'publish' }), ok({ id: 77 }), ok({ id: 77 })], stockSyncShop: SHOP });
    expect(await runConnector(t.product, { connection: 'woo' }, { productId: PRODUCT })).toEqual({
      performed: true,
      detail: 'woocommerce: linked ELEC-0001 to its WooCommerce variation (price 199.50); stock 12',
    });
    expect(t.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['GET /products', 'POST /products/70/variations/77', 'POST /products/70/variations/77']);
    expect(t.sent[0].query).toMatchObject({ sku: 'ELEC-0001' });
    expect(t.sent[2].body).toEqual({ manage_stock: true, stock_quantity: 12 });
    expect(t.link()).toEqual({ id: 'link-1', externalId: '77', detail: { parentId: 70 } });
  });

  it('makes a product the store does not have as a draft, with its SKU, price and the stock it may sell', async () => {
    const t = setup({ replies: [listed(), ok({ id: 90, status: 'draft' })], stockSyncShop: SHOP, stock: 10, openItems: [{ soHeaderId: 'so-1', quantity: 3, shippedQty: 1 }], imported: ['so-1'] });
    expect(await runConnector(t.product, { connection: 'woo' }, { productId: PRODUCT })).toEqual({ performed: true, detail: 'woocommerce: created ELEC-0001 as a draft (price 199.50, stock 8)' });
    expect(t.sent[1]).toEqual({
      method: 'POST',
      path: '/products',
      query: {},
      body: { name: 'LED Bulb 9W', type: 'simple', status: 'draft', sku: 'ELEC-0001', regular_price: '199.50', manage_stock: true, stock_quantity: 8, backorders: 'no' },
    });
    expect(t.link()).toMatchObject({ externalId: '90', detail: { parentId: null } });
  });

  it('links again when the linked product was deleted or trashed in the store, and refuses a SKU on several products', async () => {
    const t = setup({ link: simple(), replies: [gone, listed({ id: 52, type: 'simple', parent_id: 0, sku: 'ELEC-0001', status: 'publish' }), ok({ id: 52 })] });
    expect((await runConnector(t.product, { connection: 'woo' }, { productId: PRODUCT })).detail).toBe('woocommerce: linked ELEC-0001 to its WooCommerce product (price 199.50)');
    expect(t.link()).toMatchObject({ externalId: '52' });

    const trashed = setup({ link: simple(), replies: [ok({ id: 41, status: 'trash' }), listed(), ok({ id: 91 })] });
    expect((await runConnector(trashed.product, { connection: 'woo' }, { productId: PRODUCT })).detail).toBe('woocommerce: created ELEC-0001 as a draft (price 199.50)');

    const twice = setup({ replies: [listed({ id: 1, type: 'simple', sku: 'ELEC-0001' }, { id: 2, type: 'variation', parent_id: 5, sku: 'ELEC-0001' })] });
    expect(await runConnector(twice.product, { connection: 'woo' }, { productId: PRODUCT })).toEqual({
      performed: false,
      detail: 'woocommerce: SKU ELEC-0001 is on 2 WooCommerce products; make it unique in WooCommerce',
      retryable: false,
    });
  });

  it('leaves an inactive product alone, and refuses a connection of another kind', async () => {
    const inactive = setup({ active: false });
    expect(await runConnector(inactive.product, { connection: 'woo' }, { productId: PRODUCT })).toEqual({ performed: true, detail: 'woocommerce: ELEC-0001 is inactive; not synced' });
    expect(inactive.sent).toEqual([]);
    const shopify = setup({ kind: 'SHOPIFY' });
    expect((await runConnector(shopify.product, { connection: 'woo' }, { productId: PRODUCT })).detail).toBe('woocommerce: woo is a SHOPIFY connection, not a WooCommerce one');
  });
});

describe('WooInventorySyncAction', () => {
  it('sets what the store may sell: the stock in the shop, less what open orders imported from the store hold', async () => {
    const t = setup({
      link: simple(),
      replies: [ok()],
      stock: 12.75,
      // so-1 came from the store and has 2 left to ship; so-2 was entered in SoftdigitIMS and holds nothing here.
      openItems: [{ soHeaderId: 'so-1', quantity: 5, shippedQty: 3 }, { soHeaderId: 'so-2', quantity: 4, shippedQty: 0 }],
      imported: ['so-1'],
    });
    expect(await runConnector(t.inventory, { connection: 'woo' }, { productId: PRODUCT, shopId: SHOP })).toEqual({
      performed: true,
      detail: 'woocommerce: stock 10 (12.75 in stock, 2 held by open WooCommerce orders) for ELEC-0001',
    });
    expect(t.sent).toEqual([{ method: 'POST', path: '/products/41', query: {}, body: { manage_stock: true, stock_quantity: 10 } }]);
  });

  it('links by SKU first, waits for the product sync when the store has no such product, and links again when it is gone', async () => {
    const adopt = setup({ replies: [listed({ id: 41, type: 'simple', sku: 'ELEC-0001' }), ok()], stock: 3 });
    expect((await runConnector(adopt.inventory, { connection: 'woo' }, { productId: PRODUCT, shopId: SHOP })).detail).toBe('woocommerce: stock 3 for ELEC-0001');

    const none = setup({ replies: [listed()] });
    expect(await runConnector(none.inventory, { connection: 'woo' }, { productId: PRODUCT, shopId: SHOP })).toEqual({
      performed: false,
      detail: 'woocommerce: no WooCommerce product has SKU ELEC-0001: the product sync adds it and sets its stock, or give a product that SKU',
      retryable: false,
    });

    const deleted = setup({ link: simple(), replies: [gone] });
    expect(await runConnector(deleted.inventory, { connection: 'woo' }, { productId: PRODUCT, shopId: SHOP })).toEqual({
      performed: false,
      detail: 'woocommerce: the product with SKU ELEC-0001 is gone; linking again',
      retryable: true,
    });
    expect(deleted.link()).toBeNull();
  });

  it('retries when the store is busy', async () => {
    const t = setup({ link: simple(), replies: [{ status: 503, body: {} }] });
    expect(await runConnector(t.inventory, { connection: 'woo' }, { productId: PRODUCT, shopId: SHOP })).toEqual({ performed: false, detail: 'woocommerce: the store failed (HTTP 503)', retryable: true });
  });
});

describe('stock the store may sell', () => {
  it('rounds down to whole units and never goes below zero', async () => {
    expect([wooQuantity(12.75), wooQuantity(-3), wooQuantity(0)]).toEqual([12, 0, 0]);
    const t = setup({ stock: 1, openItems: [{ soHeaderId: 'so-1', quantity: 5, shippedQty: 0 }], imported: ['so-1'] });
    await expect(availableToSell(t.deps.prisma, { companyId: COMPANY }, CONNECTION, SHOP, PRODUCT)).resolves.toEqual({ stock: 1, held: 5, available: 0 });
    const none = setup({ stock: null });
    await expect(availableToSell(none.deps.prisma, { companyId: COMPANY }, CONNECTION, SHOP, PRODUCT)).resolves.toEqual({ stock: 0, held: 0, available: 0 });
  });

  it("sets an order's products again only where the stock sync sends that shop's stock", async () => {
    const elsewhere = setup({ link: simple(), stockSyncShop: '00000000-0000-4000-8000-0000000000c2' });
    expect(await restockAfterOrders(elsewhere.deps, { companyId: COMPANY } as never, elsewhere.store, SHOP, [{ id: PRODUCT, productCode: 'ELEC-0001' }], { policy: policyFor('shop.acme.test')(), purpose: 't' })).toEqual([]);
    expect(elsewhere.sent).toEqual([]);

    const here = setup({ link: simple(), replies: [ok()], stockSyncShop: SHOP, stock: 4 });
    const call = { policy: policyFor('shop.acme.test')(), deps: here.deps.http(), purpose: 't' };
    expect(await restockAfterOrders(here.deps, { companyId: COMPANY } as never, here.store, SHOP, [{ id: PRODUCT, productCode: 'ELEC-0001' }], call)).toEqual(['ELEC-0001 stock 4']);
  });
});
