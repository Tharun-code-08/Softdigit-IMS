import { BadRequestException } from '@nestjs/common';
import { WOO_ORDERS_PER_PAGE, WOO_SAME_SECOND_PAGES } from '@/common/integrations/woocommerce/woocommerce-orders';
import type { WooAccess } from '@/common/integrations/woocommerce/woocommerce-rest';
import { policyFor, runConnector } from '@/common/workflow-engine/connectors/connector-test-kit';
import type { PrismaService } from '@/prisma/prisma.service';
import { WooOrdersImportAction } from './woocommerce-orders-import.action';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const SHOP = '00000000-0000-4000-8000-0000000000c1';
const SYNC = '00000000-0000-4000-8000-0000000000d1';
const USER = '00000000-0000-4000-8000-0000000000e1';

const order = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  number: String(id),
  status: 'processing',
  created_via: 'checkout',
  currency: 'INR',
  date_created_gmt: '2026-11-09T08:00:00',
  date_modified_gmt: `2026-11-09T08:0${id % 10}:00`,
  customer_id: 77,
  billing: { first_name: 'Asha', last_name: 'Rao', company: '', email: 'Asha@Example.com', phone: '' },
  line_items: [{ sku: 'ELEC-0001', name: 'LED Bulb', quantity: 2, total: '360.00', total_tax: '64.80' }],
  ...over,
});

type Page = { orders: unknown[]; totalPages?: number };

function setup(opts: { pages?: Page[]; linked?: string[]; products?: string[]; known?: boolean; user?: boolean; create?: jest.Mock; kind?: string; stockSyncShop?: string } = {}) {
  const linked = new Set(opts.linked ?? []);
  const syncUpdates: Record<string, unknown>[] = [];
  const customers: Record<string, unknown>[] = [];
  const prisma = {
    integrationSync: {
      // The sync itself, or (asked by entity) the connection's stock sync.
      findFirst: jest.fn(async ({ where }: { where: { entity?: string } }) =>
        where.entity === 'stock' ? (opts.stockSyncShop ? { options: { shopId: opts.stockSyncShop } } : null) : { id: SYNC, cursorAt: new Date('2026-11-09T07:00:00Z'), createdById: USER },
      ),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => syncUpdates.push(data)),
    },
    integrationLink: {
      // An imported order by its WooCommerce id; a product's link (none: it is linked by SKU).
      findUnique: jest.fn(async ({ where }: { where: { connectionId_entity_externalId?: { externalId: string } } }) =>
        where.connectionId_entity_externalId && linked.has(where.connectionId_entity_externalId.externalId) ? { id: 'l' } : null,
      ),
      upsert: jest.fn(async ({ create }: { create: { entity: string; externalId: string; detail: unknown } }) => {
        linked.add(create.externalId);
        return { id: 'link-p', externalId: create.externalId, detail: create.detail };
      }),
      // The orders of a page already imported, by their WooCommerce ids; or the connection's open orders.
      findMany: jest.fn(async ({ where }: { where: { externalId?: { in: string[] } } }) =>
        where.externalId ? where.externalId.in.filter((id) => linked.has(id)).map((externalId) => ({ externalId })) : [{ localId: 'so-1' }],
      ),
    },
    stockSummary: { findFirst: jest.fn(async () => ({ currentStock: 9 })) },
    salesOrderItem: { findMany: jest.fn(async () => [{ soHeaderId: 'so-1', quantity: 2, shippedQty: 0 }]) },
    product: {
      findMany: jest.fn(async ({ where }: { where: { productCode: { in: string[] } } }) =>
        (opts.products ?? ['ELEC-0001']).filter((c) => where.productCode.in.includes(c)).map((c) => ({ id: `p-${c}`, productCode: c, uom: 'PCS' })),
      ),
    },
    customer: {
      findFirst: jest.fn(async () => (opts.known ? { id: 'cust-known' } : null)),
      upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => {
        customers.push(create);
        return { id: `cust-${String(create.customerCode)}` };
      }),
    },
    user: { findFirst: jest.fn(async () => (opts.user === false ? null : { id: USER, email: 'owner@acme.test', shopId: SHOP, role: { name: 'OWNER', permissions: ['sales_order:create'] } })) },
    // The sync creator acts through their ACTIVE membership in the company.
    companyMembership: { findUnique: jest.fn(async () => (opts.user === false ? null : { status: 'ACTIVE', defaultShopId: SHOP, role: { name: 'OWNER', permissions: ['sales_order:create'] } })) },
    shop: { findMany: jest.fn(async () => [{ id: SHOP }]) },
    systemSetting: { findUnique: jest.fn(async () => null) },
  };
  let n = 0;
  const create = opts.create ?? jest.fn(async () => ({ id: `so-${++n}`, soNumber: `SO-000${n}` }));
  const pages = opts.pages ?? [{ orders: [order(1001)], totalPages: 1 }];
  const fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const u = new URL(String(url));
    // The catalog, for setting stock again: one simple product with the SKU.
    if (u.pathname.startsWith('/wp-json/wc/v3/products')) {
      const body = (init as { method: string }).method === 'GET' ? [{ id: 41, type: 'simple', parent_id: 0, sku: 'ELEC-0001', status: 'publish' }] : { id: 41, status: 'publish' };
      return new Response(JSON.stringify(body), { status: 200 });
    }
    const page = Number(u.searchParams.get('page') ?? 1);
    const answer = pages[page - 1] ?? { orders: [] };
    return new Response(JSON.stringify(answer.orders), { status: 200, headers: answer.totalPages ? { 'x-wp-totalpages': String(answer.totalPages) } : {} });
  });
  const access: WooAccess = { storeUrl: 'https://shop.acme.test', credentials: async () => ({ key: 'ck_x', secret: 'cs_y' }) };
  const action = new WooOrdersImportAction({
    prisma: prisma as unknown as PrismaService,
    connections: async () => ({ id: CONNECTION, kind: opts.kind ?? 'WOOCOMMERCE', baseUrl: access.storeUrl, headers: {}, woocommerce: access }),
    policy: policyFor('shop.acme.test'),
    http: () => ({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }),
    salesOrders: { create } as never,
  });
  const run = () => runConnector(action, { connection: 'shop', shopId: SHOP }, { companyId: COMPANY, syncId: SYNC });
  return { run, create, prisma, syncUpdates, customers, linked, fetch };
}

describe('WooOrdersImportAction', () => {
  it('makes each new order a sales order in the shop, as the sync creator, once, and moves the cursor past it', async () => {
    const t = setup();
    expect(await t.run()).toEqual({ performed: true, detail: 'woocommerce: imported 1 order(s): #1001 → SO-0001' });
    const [user, dto] = t.create.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(user).toMatchObject({ id: USER, companyId: COMPANY, tenantShopIds: [SHOP], permissions: ['sales_order:create'] });
    expect(dto).toEqual({
      shopId: SHOP,
      customerId: 'cust-WOO-SHOP-77',
      orderDate: '2026-11-09T08:00:00.000Z',
      currency: 'INR',
      remarks: 'WooCommerce order #1001',
      items: [{ productId: 'p-ELEC-0001', quantity: 2, uom: 'PCS', unitPrice: 180, taxRate: 0.18 }],
      // Order ids are a store's own: the key names the connection.
      idempotencyKey: `woocommerce-order:${CONNECTION}:1001`,
    });
    expect(t.customers[0]).toMatchObject({ customerCode: 'WOO-SHOP-77', customerName: 'Asha Rao', email: 'asha@example.com', phone: null, shopId: SHOP });
    expect(t.linked.has('1001')).toBe(true);
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date('2026-11-09T08:01:00Z'), cursorId: null }]);

    // Already imported: nothing more is made, and the cursor still moves.
    const again = setup({ linked: ['1001'] });
    expect((await again.run()).detail).toBe('woocommerce: no new orders');
    expect(again.create).not.toHaveBeenCalled();
    expect(again.syncUpdates).toHaveLength(1);
  });

  it('skips its own orders and orders without a SKU, uses a known customer, and leaves out lines without a SKU with a note', async () => {
    const t = setup({
      known: true,
      pages: [
        {
          orders: [
            order(1001, { created_via: 'softdigit-ims' }),
            order(1002, { line_items: [{ sku: '', name: 'Gift card', quantity: 1, total: '500.00', total_tax: '0.00' }] }),
            order(1003, {
              line_items: [
                { sku: 'ELEC-0001', name: 'LED Bulb', quantity: 1, total: '180.00', total_tax: '32.40' },
                { sku: null, name: 'Gift wrap', quantity: 1, total: '20.00', total_tax: '0.00' },
              ],
            }),
          ],
        },
      ],
    });
    expect((await t.run()).detail).toBe('woocommerce: imported 1 order(s): #1003 → SO-0001; skipped #1001 (made by SoftdigitIMS), #1002 (no line with a SKU)');
    expect((t.create.mock.calls[0] as unknown as [unknown, { customerId: string; remarks: string }])[1]).toMatchObject({
      customerId: 'cust-known',
      remarks: 'WooCommerce order #1003; left out: 1 × Gift wrap (no SKU)',
    });
    expect(t.syncUpdates).toHaveLength(3);
  });

  it('books a guest by their order, and an order with neither email nor phone to the store’s online customer', async () => {
    const guest = setup({ pages: [{ orders: [order(1001, { customer_id: 0, billing: { first_name: '', last_name: '', company: 'Rao Traders', email: '', phone: '+91 98450 00000' } })] }] });
    await guest.run();
    expect(guest.customers[0]).toMatchObject({ customerCode: 'WOO-SHOP-O1001', customerName: 'Rao Traders', email: null, phone: '+91 98450 00000' });

    const nobody = setup({ pages: [{ orders: [order(1001, { customer_id: 0, billing: {} })] }] });
    await nobody.run();
    expect(nobody.customers[0]).toEqual({ shopId: SHOP, customerCode: 'WOO-SHOP-ONLINE', customerName: 'WooCommerce online customer (shop)', createdById: USER });
  });

  it('stops at an order with an SKU the shop does not have, with the cursor before it, keeping what it imported', async () => {
    const t = setup({ pages: [{ orders: [order(1001), order(1002, { line_items: [{ sku: 'NEW-1', name: 'New', quantity: 1, total: '5.00', total_tax: '0.00' }] })] }] });
    expect(await t.run()).toEqual({
      performed: false,
      detail: 'woocommerce: imported 1 order(s): #1001 → SO-0001; stopped at #1002: SKU NEW-1 is not a product of this shop',
      retryable: false,
    });
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date('2026-11-09T08:01:00Z'), cursorId: null }]);
  });

  it('stops when the sales order rules refuse it, when the creator can no longer act, and on a connection of another kind', async () => {
    const refused = setup({ create: jest.fn(async () => Promise.reject(new BadRequestException('Sales orders require a paid plan'))) });
    expect((await refused.run()).detail).toBe('woocommerce: no new orders; stopped at #1001: Sales orders require a paid plan');
    expect(refused.syncUpdates).toEqual([]);

    const gone = setup({ user: false });
    expect((await gone.run()).detail).toMatch(/^woocommerce: the user who created the sync can no longer act/);

    const shopify = setup({ kind: 'SHOPIFY' });
    expect(await shopify.run()).toEqual({ performed: false, detail: 'woocommerce: shop is a SHOPIFY connection, not a WooCommerce one', retryable: false });
  });

  it('runs again at once after a full page, and reads past a whole page that shares one second', async () => {
    const full = setup({ pages: [{ orders: [order(1001)], totalPages: 2 }] });
    await full.run();
    expect(full.syncUpdates.at(-1)).toEqual({ nextRunAt: expect.any(Date) });

    // A bulk edit: a whole page in one second would be read again forever, so the run reads page 2 as well.
    const bulk = Array.from({ length: WOO_ORDERS_PER_PAGE }, (_, i) => order(2000 + i, { date_modified_gmt: '2026-11-09T09:00:00' }));
    const t = setup({ pages: [{ orders: bulk, totalPages: 2 }, { orders: [order(3001, { date_modified_gmt: '2026-11-09T09:00:01' })], totalPages: 2 }] });
    expect((await t.run()).performed).toBe(true);
    expect(t.fetch).toHaveBeenCalledTimes(2);
    expect(t.create).toHaveBeenCalledTimes(WOO_ORDERS_PER_PAGE + 1);
    expect(t.syncUpdates.at(-1)).toEqual({ cursorAt: new Date('2026-11-09T09:00:01Z'), cursorId: null });

    // More than the run reads in one second: it says so instead of looping.
    const endless = setup({ pages: Array.from({ length: WOO_SAME_SECOND_PAGES + 1 }, () => ({ orders: bulk, totalPages: WOO_SAME_SECOND_PAGES + 5 })), linked: bulk.map((o) => String(o.id)) });
    expect(await endless.run()).toEqual({ performed: false, detail: expect.stringMatching(/orders changed at 2026-11-09T09:00:00.000Z: reset the sync past that time$/), retryable: false });
    expect(endless.fetch).toHaveBeenCalledTimes(WOO_SAME_SECOND_PAGES);
  });

  it("sets the imported order's products' stock again where the stock sync sends this shop's stock", async () => {
    const t = setup({ stockSyncShop: SHOP });
    // 9 in stock, 2 held by the order just imported: the store may sell 7.
    expect(await t.run()).toEqual({ performed: true, detail: 'woocommerce: imported 1 order(s): #1001 → SO-0001; set ELEC-0001 stock 7 (9 in stock, 2 held by open WooCommerce orders)' });
    const writes = t.fetch.mock.calls.filter((c) => (c[1] as { method: string }).method === 'POST');
    expect(writes.map((c) => [new URL(String(c[0])).pathname, JSON.parse((c[1] as { body: string }).body)])).toEqual([['/wp-json/wc/v3/products/41', { manage_stock: true, stock_quantity: 7 }]]);

    // Elsewhere, or with no stock sync: nothing is set.
    const other = setup({ stockSyncShop: '00000000-0000-4000-8000-0000000000c2' });
    expect((await other.run()).detail).toBe('woocommerce: imported 1 order(s): #1001 → SO-0001');
  });

  it("retries when the store fails, keeping what it imported, and needs a person when the key is refused", async () => {
    const t = setup();
    t.fetch.mockResolvedValueOnce(new Response('<html>busy</html>', { status: 503 }));
    expect(await t.run()).toEqual({ performed: false, detail: 'woocommerce: the store failed (HTTP 503)', retryable: true });
    t.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'woocommerce_rest_authentication_error', message: 'Invalid signature.', data: { status: 401 } }), { status: 401 }));
    expect(await t.run()).toEqual({ performed: false, detail: 'woocommerce: woocommerce_rest_authentication_error: Invalid signature.', retryable: false });
  });
});
