import { Prisma } from '@prisma/client';
import type { ShopifyAccess } from '@/common/integrations/shopify/shopify-admin';
import type { PrismaService } from '@/prisma/prisma.service';
import { policyFor, runConnector } from './connector-test-kit';
import { shopifyQuantity, ShopifyInventorySyncAction, ShopifyProductSyncAction } from './shopify-actions';

const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const PRODUCT = '00000000-0000-4000-8000-0000000000b1';
const SHOP = '00000000-0000-4000-8000-0000000000c1';
const LOCATION = 'gid://shopify/Location/7';
const VARIANT = { variantId: 'gid://shopify/ProductVariant/1', productId: 'gid://shopify/Product/9', inventoryItemId: 'gid://shopify/InventoryItem/5' };

type Answers = Record<string, unknown[]>;
type Link = { id: string; externalId: string; detail: Record<string, unknown> };

/**
 * A fake store that answers each operation (VariantsBySku, UpsertDraftProduct, UpdateVariant,
 * SetOnHand, Activate) from its own queue, and a fake database holding one product, its
 * stock, its link and the connection's stock syncs.
 */
function setup(opts: { answers?: Answers; link?: Link | null; active?: boolean; stock?: number | null; stockSyncs?: { options: unknown }[]; kind?: string; throttled?: boolean } = {}) {
  const answers: Answers = { UpdateVariant: [{ productVariantsBulkUpdate: { userErrors: [] } }], SetOnHand: [{ inventorySetQuantities: { userErrors: [] } }], Activate: [{ inventoryActivate: { userErrors: [] } }], ...opts.answers };
  const sent: { op: string; variables: Record<string, unknown> }[] = [];
  const fetch = jest.fn(async (_url: URL, init: { body: string }) => {
    const { query, variables } = JSON.parse(init.body) as { query: string; variables: Record<string, unknown> };
    const op = /(?:query|mutation) (\w+)/.exec(query)![1];
    sent.push({ op, variables });
    if (opts.throttled) return new Response(JSON.stringify({ errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] }), { status: 200 });
    const queue = answers[op] ?? [];
    return new Response(JSON.stringify({ data: queue.length > 1 ? queue.shift() : queue[0] }), { status: 200 });
  });
  let link: Link | null = opts.link === undefined ? null : opts.link;
  const prisma = {
    product: {
      findFirst: jest.fn(async () => ({ id: PRODUCT, productCode: 'ELEC-0001', description: 'LED Bulb 9W', sellingPrice: new Prisma.Decimal('199.5'), isActive: opts.active ?? true, category: 'Electricals', brand: 'Lumen' })),
    },
    integrationLink: {
      findUnique: jest.fn(async () => link),
      upsert: jest.fn(async ({ create }: { create: { externalId: string; detail: Record<string, unknown> } }) => (link ??= { id: 'link-1', externalId: create.externalId, detail: create.detail })),
      deleteMany: jest.fn(async () => {
        link = null;
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }: { data: { detail: Record<string, unknown> } }) => (link = { ...link!, detail: data.detail })),
    },
    stockSummary: { findFirst: jest.fn(async () => (opts.stock === null ? null : { currentStock: new Prisma.Decimal(opts.stock ?? 12.75) })) },
    integrationSync: { findMany: jest.fn(async () => opts.stockSyncs ?? []) },
  };
  const access: ShopifyAccess = { storeUrl: 'https://acme.myshopify.com', token: async () => 'shpat_x' };
  const deps = {
    prisma: prisma as unknown as PrismaService,
    connections: async (name: string) => (name === 'store' ? { id: CONNECTION, kind: opts.kind ?? 'SHOPIFY', baseUrl: access.storeUrl, headers: {}, shopify: access } : null),
    policy: policyFor('*.myshopify.com'),
    http: () => ({ resolve: async () => [{ address: '23.227.38.65', family: 4 }], fetch: fetch as never }),
  };
  return { product: new ShopifyProductSyncAction(deps), inventory: new ShopifyInventorySyncAction(deps), sent, prisma, link: () => link };
}

const linked = (activeAt: string[] = []): Link => ({ id: 'link-1', externalId: VARIANT.variantId, detail: { productId: VARIANT.productId, inventoryItemId: VARIANT.inventoryItemId, activeAt } });
const skuAnswer = (...variants: (typeof VARIANT & { sku?: string })[]) => ({
  productVariants: { nodes: variants.map((v) => ({ id: v.variantId, sku: v.sku ?? 'ELEC-0001', product: { id: v.productId }, inventoryItem: { id: v.inventoryItemId } })) },
});

describe('ShopifyProductSyncAction', () => {
  it("updates a linked variant's price and SKU, and nothing else", async () => {
    const t = setup({ link: linked() });
    expect(await runConnector(t.product, { connection: 'store' }, { productId: PRODUCT })).toEqual({ performed: true, detail: 'shopify: updated ELEC-0001 (price 199.50)' });
    expect(t.sent.map((s) => s.op)).toEqual(['UpdateVariant']);
    expect(t.sent[0].variables).toEqual({ productId: VARIANT.productId, variants: [{ id: VARIANT.variantId, price: '199.50', inventoryItem: { sku: 'ELEC-0001' } }] });
  });

  it('links a product to the variant that has its code as SKU, and sets its stock where the stock syncs set it', async () => {
    const t = setup({ answers: { VariantsBySku: [skuAnswer(VARIANT)] }, stockSyncs: [{ options: { shopId: SHOP, locationId: LOCATION } }] });
    const result = await runConnector(t.product, { connection: 'store' }, { productId: PRODUCT });
    expect(result).toEqual({ performed: true, detail: `shopify: linked ELEC-0001 to its Shopify variant (price 199.50); on hand 12 at ${LOCATION}` });
    expect(t.sent.map((s) => s.op)).toEqual(['VariantsBySku', 'UpdateVariant', 'SetOnHand', 'Activate']);
    expect(t.link()).toMatchObject({ externalId: VARIANT.variantId, detail: { productId: VARIANT.productId, inventoryItemId: VARIANT.inventoryItemId, activeAt: [LOCATION] } });
  });

  it('creates a product missing from Shopify as a draft with its SKU, price and tracked stock', async () => {
    const created = { productSet: { product: { id: VARIANT.productId, variants: { nodes: [{ id: VARIANT.variantId, inventoryItem: { id: VARIANT.inventoryItemId } }] } }, userErrors: [] } };
    const t = setup({ answers: { VariantsBySku: [skuAnswer()], UpsertDraftProduct: [created] } });
    expect(await runConnector(t.product, { connection: 'store' }, { productId: PRODUCT })).toEqual({ performed: true, detail: 'shopify: created ELEC-0001 as a draft (price 199.50)' });
    expect(t.sent.map((s) => s.op)).toEqual(['VariantsBySku', 'UpsertDraftProduct', 'UpdateVariant']);
    expect(t.sent[1].variables).toMatchObject({ identifier: { handle: 'ims-elec-0001' }, input: { title: 'LED Bulb 9W', status: 'DRAFT', vendor: 'Lumen', productType: 'Electricals' } });
    expect(t.sent[2].variables.variants).toEqual([{ id: VARIANT.variantId, price: '199.50', inventoryItem: { sku: 'ELEC-0001', tracked: true }, inventoryPolicy: 'DENY' }]);
    expect(t.link()).toMatchObject({ externalId: VARIANT.variantId });
  });

  it('links again when the linked variant was deleted in Shopify', async () => {
    const t = setup({
      link: linked(),
      answers: { UpdateVariant: [{ productVariantsBulkUpdate: { userErrors: [{ code: 'PRODUCT_VARIANT_DOES_NOT_EXIST', message: 'gone' }] } }, { productVariantsBulkUpdate: { userErrors: [] } }], VariantsBySku: [skuAnswer({ ...VARIANT, variantId: 'gid://shopify/ProductVariant/2' })] },
    });
    expect((await runConnector(t.product, { connection: 'store' }, { productId: PRODUCT })).detail).toMatch(/^shopify: linked ELEC-0001/);
    expect(t.prisma.integrationLink.deleteMany).toHaveBeenCalled();
    expect(t.link()).toMatchObject({ externalId: 'gid://shopify/ProductVariant/2' });
  });

  it('refuses an SKU on two Shopify variants, an inactive product, a non-Shopify connection and a missing product', async () => {
    const twice = setup({ answers: { VariantsBySku: [skuAnswer(VARIANT, { ...VARIANT, variantId: 'gid://shopify/ProductVariant/2' })] } });
    expect(await runConnector(twice.product, { connection: 'store' }, { productId: PRODUCT })).toEqual({
      performed: false,
      detail: 'shopify: SKU ELEC-0001 is on 2 Shopify variants; make it unique in Shopify',
      retryable: false,
    });
    const inactive = setup({ active: false });
    expect(await runConnector(inactive.product, { connection: 'store' }, { productId: PRODUCT })).toEqual({ performed: true, detail: 'shopify: ELEC-0001 is inactive; not synced' });
    expect(inactive.sent).toEqual([]);
    expect((await runConnector(setup({ kind: 'REST' }).product, { connection: 'store' }, { productId: PRODUCT })).detail).toBe('shopify: store is a REST connection, not a Shopify one');
    expect((await runConnector(setup().product, { connection: 'gone' }, { productId: PRODUCT })).detail).toBe('shopify: no connection named gone');
    expect((await runConnector(setup().product, { connection: 'store' })).detail).toBe('shopify: no product to sync');
  });

  it("reports Shopify's errors as the client classifies them: throttling is retried", async () => {
    expect(await runConnector(setup({ throttled: true }).product, { connection: 'store' }, { productId: PRODUCT })).toEqual({
      performed: false,
      detail: 'shopify: THROTTLED: Throttled',
      retryable: true,
    });
  });
});

describe('ShopifyInventorySyncAction', () => {
  const params = { connection: 'store', locationId: LOCATION };
  const ctx = { productId: PRODUCT, shopId: SHOP };

  it('sets the on-hand count in whole units at the location, and activates the item there only once', async () => {
    const t = setup({ link: linked(), stock: 12.75 });
    expect(await runConnector(t.inventory, params, ctx)).toEqual({ performed: true, detail: `shopify: on hand 12 for ELEC-0001 at ${LOCATION}` });
    expect(t.sent.map((s) => s.op)).toEqual(['SetOnHand', 'Activate']);
    expect(t.sent[0].variables.input).toMatchObject({ name: 'on_hand', quantities: [{ inventoryItemId: VARIANT.inventoryItemId, locationId: LOCATION, quantity: 12, changeFromQuantity: null }] });

    await runConnector(t.inventory, params, ctx);
    expect(t.sent.map((s) => s.op)).toEqual(['SetOnHand', 'Activate', 'SetOnHand']);
  });

  it('links by SKU when it can, and otherwise waits for the product sync', async () => {
    const adopt = setup({ answers: { VariantsBySku: [skuAnswer(VARIANT)] }, stock: null });
    expect((await runConnector(adopt.inventory, params, ctx)).detail).toBe(`shopify: on hand 0 for ELEC-0001 at ${LOCATION}`);
    expect(adopt.link()).toMatchObject({ externalId: VARIANT.variantId });

    const none = setup({ answers: { VariantsBySku: [skuAnswer()] } });
    expect(await runConnector(none.inventory, params, ctx)).toEqual({
      performed: false,
      detail: 'shopify: no Shopify variant has SKU ELEC-0001: the product sync adds it and sets its stock, or give a variant that SKU',
      retryable: false,
    });
  });

  it('forgets a link whose inventory item is gone, and tries again', async () => {
    const t = setup({ link: linked([LOCATION]), answers: { SetOnHand: [{ inventorySetQuantities: { userErrors: [{ code: 'INVALID_INVENTORY_ITEM', message: 'gone' }] } }] } });
    expect(await runConnector(t.inventory, params, ctx)).toEqual({ performed: false, detail: 'shopify: the inventory item of ELEC-0001 is gone; linking again', retryable: true });
    expect(t.link()).toBeNull();
  });

  it('keeps the quantity when activation is refused, says so, and activates on a later push', async () => {
    const t = setup({ link: linked(), answers: { Activate: [{ inventoryActivate: { userErrors: [{ message: 'Location is not active' }] } }, { inventoryActivate: { userErrors: [] } }] } });
    expect((await runConnector(t.inventory, params, ctx)).detail).toBe(`shopify: on hand 12 for ELEC-0001 at ${LOCATION} (set, but not activated at the location: Location is not active)`);
    expect(t.link()?.detail.activeAt).toEqual([]);
    await runConnector(t.inventory, params, ctx);
    expect(t.link()?.detail.activeAt).toEqual([LOCATION]);
  });

  it('counts whole units, never below zero', () => {
    expect(shopifyQuantity(new Prisma.Decimal('3.999'))).toBe(3);
    expect(shopifyQuantity(new Prisma.Decimal('-2'))).toBe(0);
    expect(shopifyQuantity(null)).toBe(0);
  });
});
