import { DEFAULT_EGRESS_LIMITS, type EgressPolicy } from '@/common/net/safe-egress';
import type { ShopifyAccess } from './shopify-admin';
import { lineAmounts, ORDERS_PER_PAGE, ordersChangedSince, skipReason, SOFTDIGIT_TAG, type ShopifyOrder } from './shopify-orders';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['*.myshopify.com'] };
const access: ShopifyAccess = { storeUrl: 'https://acme.myshopify.com', token: async () => 'shpat_x' };

const node = (over: Record<string, unknown> = {}) => ({
  id: 'gid://shopify/Order/1001',
  name: '#1001',
  createdAt: '2026-11-09T08:00:00Z',
  updatedAt: '2026-11-09T08:05:00Z',
  cancelledAt: null,
  test: false,
  email: 'asha@example.com',
  phone: null,
  currencyCode: 'INR',
  taxesIncluded: false,
  tags: [],
  customer: { id: 'gid://shopify/Customer/77', email: 'asha@example.com', firstName: 'Asha', lastName: 'Rao', phone: null },
  lineItems: {
    nodes: [
      { sku: ' ELEC-0001 ', title: 'LED Bulb', currentQuantity: 2, discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '180.00' } }, taxLines: [{ rate: 0.09 }, { rate: 0.09 }] },
      { sku: '', title: 'Gift wrap', currentQuantity: 1, discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '20.00' } }, taxLines: [] },
    ],
    pageInfo: { hasNextPage: false },
  },
  ...over,
});

function store(answer: unknown) {
  const sent: { query: string; variables: Record<string, unknown> }[] = [];
  const fetch = jest.fn(async (_url: URL, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ data: answer }), { status: 200 });
  });
  return { sent, call: { policy, deps: { resolve: async () => [{ address: '23.227.38.65', family: 4 }], fetch: fetch as never }, purpose: 'test' } };
}

describe('ordersChangedSince', () => {
  it('reads a page of orders changed at or after the cursor, oldest change first, under the query cost limit', async () => {
    const { sent, call } = store({ orders: { nodes: [node()], pageInfo: { hasNextPage: true } } });
    const page = await ordersChangedSince(access, new Date('2026-11-09T08:00:00Z'), call);
    expect(sent[0].query).toContain('orders(first: $first, sortKey: UPDATED_AT, query: $query)');
    expect(sent[0].query).toContain('lineItems(first: 50)');
    expect(sent[0].variables).toEqual({ first: ORDERS_PER_PAGE, query: "updated_at:>='2026-11-09T08:00:00.000Z'" });
    expect(page.more).toBe(true);
    expect(page.orders[0]).toMatchObject({
      id: 'gid://shopify/Order/1001',
      moreLines: false,
      lines: [
        { sku: 'ELEC-0001', title: 'LED Bulb', currentQuantity: 2, unitPrice: '180.00', taxRates: [0.09, 0.09] },
        { sku: null, title: 'Gift wrap', currentQuantity: 1, unitPrice: '20.00', taxRates: [] },
      ],
    });

    const first = store({ orders: { nodes: [], pageInfo: { hasNextPage: false } } });
    await ordersChangedSince(access, null, first.call);
    expect(first.sent[0].variables).toEqual({ first: ORDERS_PER_PAGE, query: null });
  });
});

describe('which orders are imported', () => {
  const order = (over: Partial<ShopifyOrder> = {}): ShopifyOrder => ({
    ...(node() as unknown as ShopifyOrder),
    lines: [{ sku: 'ELEC-0001', title: 'LED Bulb', currentQuantity: 2, unitPrice: '180.00', taxRates: [0.18] }],
    moreLines: false,
    ...over,
  });

  it('skips test and cancelled orders, those SoftdigitIMS made, and those with no line with a SKU', () => {
    expect(skipReason(order())).toBeNull();
    expect(skipReason(order({ test: true }))).toBe('a test order');
    expect(skipReason(order({ cancelledAt: '2026-11-09T09:00:00Z' }))).toBe('cancelled');
    expect(skipReason(order({ tags: [SOFTDIGIT_TAG] }))).toBe('made by SoftdigitIMS');
    expect(skipReason(order({ lines: [{ sku: null, title: 'Gift card', currentQuantity: 1, unitPrice: '500.00', taxRates: [] }] }))).toBe('no line with a SKU');
    expect(skipReason(order({ lines: [{ sku: 'ELEC-0001', title: 'Removed', currentQuantity: 0, unitPrice: '1.00', taxRates: [] }] }))).toBe('no line with a SKU');
  });

  it('prices a line before tax, with its tax rate as a fraction, from a store that shows prices with or without tax', () => {
    const line = { sku: 'A', title: 'A', currentQuantity: 1, unitPrice: '118.00', taxRates: [0.09, 0.09] };
    expect(lineAmounts(line, false)).toEqual({ unitPrice: 118, taxRate: 0.18 });
    expect(lineAmounts(line, true)).toEqual({ unitPrice: 100, taxRate: 0.18 });
    expect(lineAmounts({ ...line, taxRates: [] }, true)).toEqual({ unitPrice: 118, taxRate: 0 });
  });
});
