import { BadRequestException } from '@nestjs/common';
import type { ShopifyAccess } from '@/common/integrations/shopify/shopify-admin';
import { policyFor, runConnector } from '@/common/workflow-engine/connectors/connector-test-kit';
import type { PrismaService } from '@/prisma/prisma.service';
import { ONLINE_CUSTOMER_CODE, ShopifyOrdersImportAction } from './shopify-orders-import.action';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const SHOP = '00000000-0000-4000-8000-0000000000c1';
const SYNC = '00000000-0000-4000-8000-0000000000d1';
const USER = '00000000-0000-4000-8000-0000000000e1';

const order = (n: number, over: Record<string, unknown> = {}) => ({
  id: `gid://shopify/Order/${n}`,
  name: `#${n}`,
  createdAt: '2026-11-09T08:00:00Z',
  updatedAt: `2026-11-09T08:0${n % 10}:00Z`,
  cancelledAt: null,
  test: false,
  email: 'asha@example.com',
  phone: null,
  currencyCode: 'INR',
  taxesIncluded: false,
  tags: [],
  customer: { id: 'gid://shopify/Customer/77', email: 'Asha@Example.com', firstName: 'Asha', lastName: 'Rao', phone: null },
  lineItems: {
    nodes: [{ sku: 'ELEC-0001', title: 'LED Bulb', currentQuantity: 2, discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '180.00' } }, taxLines: [{ rate: 0.18 }] }],
    pageInfo: { hasNextPage: false },
  },
  ...over,
});

function setup(opts: { orders?: unknown[]; more?: boolean; linked?: string[]; products?: string[]; known?: boolean; user?: boolean; create?: jest.Mock } = {}) {
  const linked = new Set(opts.linked ?? []);
  const syncUpdates: Record<string, unknown>[] = [];
  const customers: Record<string, unknown>[] = [];
  const prisma = {
    integrationSync: {
      findFirst: jest.fn(async () => ({ id: SYNC, cursorAt: new Date('2026-11-09T07:00:00Z'), createdById: USER })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => syncUpdates.push(data)),
    },
    integrationLink: {
      findUnique: jest.fn(async ({ where }: { where: { connectionId_entity_externalId: { externalId: string } } }) =>
        linked.has(where.connectionId_entity_externalId.externalId) ? { id: 'l' } : null,
      ),
      upsert: jest.fn(async ({ create }: { create: { externalId: string } }) => linked.add(create.externalId)),
    },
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
  const fetch = jest.fn(async () => new Response(JSON.stringify({ data: { orders: { nodes: opts.orders ?? [order(1001)], pageInfo: { hasNextPage: opts.more ?? false } } } }), { status: 200 }));
  const access: ShopifyAccess = { storeUrl: 'https://acme.myshopify.com', token: async () => 'shpat_x' };
  const action = new ShopifyOrdersImportAction({
    prisma: prisma as unknown as PrismaService,
    connections: async () => ({ id: CONNECTION, kind: 'SHOPIFY', baseUrl: access.storeUrl, headers: {}, shopify: access }),
    policy: policyFor('*.myshopify.com'),
    http: () => ({ resolve: async () => [{ address: '23.227.38.65', family: 4 }], fetch: fetch as never }),
    salesOrders: { create } as never,
  });
  const run = () => runConnector(action, { connection: 'store', shopId: SHOP }, { companyId: COMPANY, syncId: SYNC });
  return { run, create, prisma, syncUpdates, customers, linked };
}

describe('ShopifyOrdersImportAction', () => {
  it('makes each new order a sales order in the shop, as the sync creator, once, and moves the cursor past it', async () => {
    const t = setup();
    expect(await t.run()).toEqual({ performed: true, detail: 'shopify: imported 1 order(s): #1001 → SO-0001' });
    const [user, dto] = t.create.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(user).toMatchObject({ id: USER, companyId: COMPANY, tenantShopIds: [SHOP], permissions: ['sales_order:create'] });
    expect(dto).toEqual({
      shopId: SHOP,
      customerId: 'cust-SHOPIFY-77',
      orderDate: '2026-11-09T08:00:00Z',
      currency: 'INR',
      remarks: 'Shopify order #1001',
      items: [{ productId: 'p-ELEC-0001', quantity: 2, uom: 'PCS', unitPrice: 180, taxRate: 0.18 }],
      idempotencyKey: 'shopify-order:gid://shopify/Order/1001',
    });
    expect(t.customers[0]).toMatchObject({ customerCode: 'SHOPIFY-77', customerName: 'Asha Rao', email: 'asha@example.com', shopId: SHOP });
    expect(t.linked.has('gid://shopify/Order/1001')).toBe(true);
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date('2026-11-09T08:01:00Z'), cursorId: null }]);

    // Already imported: nothing more is made.
    const again = setup({ linked: ['gid://shopify/Order/1001'] });
    expect((await again.run()).detail).toBe('shopify: no new orders');
    expect(again.create).not.toHaveBeenCalled();
  });

  it('skips test and cancelled orders and its own, uses a known customer, and keeps custom lines out with a note', async () => {
    const t = setup({
      known: true,
      orders: [
        order(1001, { test: true }),
        order(1002, { cancelledAt: '2026-11-09T09:00:00Z' }),
        order(1003, { tags: ['softdigit-ims'] }),
        order(1004, {
          lineItems: {
            nodes: [
              { sku: 'ELEC-0001', title: 'LED Bulb', currentQuantity: 1, discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '180.00' } }, taxLines: [] },
              { sku: null, title: 'Gift wrap', currentQuantity: 1, discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '20.00' } }, taxLines: [] },
            ],
            pageInfo: { hasNextPage: false },
          },
        }),
      ],
    });
    expect((await t.run()).detail).toBe('shopify: imported 1 order(s): #1004 → SO-0001; skipped #1001 (a test order), #1002 (cancelled), #1003 (made by SoftdigitIMS)');
    expect((t.create.mock.calls[0] as unknown as [unknown, { customerId: string; remarks: string }])[1]).toMatchObject({
      customerId: 'cust-known',
      remarks: 'Shopify order #1004; left out: 1 × Gift wrap (no SKU)',
    });
    expect(t.syncUpdates).toHaveLength(4);
  });

  it('stops at an order with an SKU the shop does not have, with the cursor before it, keeping what it imported', async () => {
    const t = setup({ orders: [order(1001), order(1002, { lineItems: { nodes: [{ sku: 'NEW-1', title: 'New', currentQuantity: 1, discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '5.00' } }, taxLines: [] }], pageInfo: { hasNextPage: false } } })] });
    expect(await t.run()).toEqual({
      performed: false,
      detail: 'shopify: imported 1 order(s): #1001 → SO-0001; stopped at #1002: SKU NEW-1 is not a product of this shop',
      retryable: false,
    });
    expect(t.syncUpdates).toEqual([{ cursorAt: new Date('2026-11-09T08:01:00Z'), cursorId: null }]);
  });

  it('stops when the sales order rules refuse it, and when the creator can no longer act for the company', async () => {
    const refused = setup({ create: jest.fn(async () => Promise.reject(new BadRequestException('Sales orders require a paid plan'))) });
    expect((await refused.run()).detail).toBe('shopify: no new orders; stopped at #1001: Sales orders require a paid plan');
    expect(refused.syncUpdates).toEqual([]);

    const gone = setup({ user: false });
    expect((await gone.run()).detail).toMatch(/^shopify: the user who created the sync can no longer act/);
  });

  it('puts an order with neither email nor phone on the online customer, and runs again at once after a full page', async () => {
    const t = setup({ orders: [order(1001, { email: null, customer: null })], more: true });
    await t.run();
    expect(t.customers[0]).toEqual({ shopId: SHOP, customerCode: ONLINE_CUSTOMER_CODE, customerName: 'Shopify online customer', createdById: USER });
    expect(t.syncUpdates.at(-1)).toEqual({ nextRunAt: expect.any(Date) });
  });
});
