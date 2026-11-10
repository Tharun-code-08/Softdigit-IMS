import { DEFAULT_EGRESS_LIMITS, type EgressPolicy } from '@/common/net/safe-egress';
import { fromWooGmt, lineAmounts, ordersChangedSince, skipReason, WOO_ORDERS_PER_PAGE, wooDate, type WooOrder } from './woocommerce-orders';
import type { WooAccess } from './woocommerce-rest';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['shop.example.com'] };
const access: WooAccess = { storeUrl: 'https://shop.example.com', credentials: async () => ({ key: 'ck_1', secret: 'cs_2' }) };

const rawOrder = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  number: String(id),
  status: 'processing',
  created_via: 'checkout',
  payment_method: 'cod',
  currency: 'INR',
  date_created_gmt: '2026-11-09T08:00:00',
  date_modified_gmt: '2026-11-09T08:05:00',
  customer_id: 77,
  billing: { first_name: 'Asha', last_name: 'Rao', company: '', email: 'Asha@Example.com', phone: '' },
  line_items: [{ sku: 'ELEC-0001', name: 'LED Bulb', quantity: 2, total: '360.00', total_tax: '64.80' }],
  ...over,
});

function setup(body: unknown, headers: Record<string, string> = {}) {
  const fetch = jest.fn(async (_url: unknown, _init?: unknown) => new Response(JSON.stringify(body), { status: 200, headers }));
  const call = { policy, deps: { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }, purpose: 'test' };
  const query = (n = 0) => Object.fromEntries(new URL(String(fetch.mock.calls[n][0])).searchParams);
  return { fetch, call, query };
}

describe('WooCommerce dates', () => {
  it('sends UTC with no offset, which every WooCommerce takes as given with dates_are_gmt, and reads *_gmt dates as UTC', () => {
    expect(wooDate(new Date('2026-11-09T08:00:00.500Z'))).toBe('2026-11-09T08:00:00');
    expect(fromWooGmt('2026-11-09T08:05:00')).toBe('2026-11-09T08:05:00.000Z');
    expect(fromWooGmt(null)).toBeNull();
    expect(fromWooGmt('yesterday')).toBeNull();
  });
});

describe('ordersChangedSince', () => {
  it('reads one page of sales, oldest change first, from a second before the cursor', async () => {
    const t = setup([rawOrder(1001)], { 'x-wp-totalpages': '1' });
    const page = await ordersChangedSince(access, new Date('2026-11-09T08:00:00Z'), t.call);
    expect(t.query()).toEqual({
      status: 'on-hold,processing,completed',
      orderby: 'modified',
      order: 'asc',
      per_page: String(WOO_ORDERS_PER_PAGE),
      page: '1',
      _fields: 'id,number,status,created_via,payment_method,currency,date_created_gmt,date_modified_gmt,customer_id,billing,line_items',
      modified_after: '2026-11-09T07:59:59',
      dates_are_gmt: 'true',
    });
    expect(page).toEqual({
      more: false,
      orders: [
        {
          id: 1001,
          number: '1001',
          status: 'processing',
          createdVia: 'checkout',
          paymentMethod: 'cod',
          currency: 'INR',
          createdAt: '2026-11-09T08:00:00.000Z',
          modifiedAt: '2026-11-09T08:05:00.000Z',
          customerId: 77,
          billing: { firstName: 'Asha', lastName: 'Rao', company: '', email: 'asha@example.com', phone: null },
          lines: [{ sku: 'ELEC-0001', name: 'LED Bulb', quantity: 2, total: 360, totalTax: 64.8 }],
        },
      ],
    });
  });

  it('reads every sale from the start without a cursor, and says when more pages wait', async () => {
    const t = setup([rawOrder(1)], { 'x-wp-totalpages': '3' });
    expect((await ordersChangedSince(access, null, t.call, 2)).more).toBe(true);
    expect(t.query()).not.toHaveProperty('modified_after');
    expect(t.query().page).toBe('2');
    // No totals header: a full page means there may be more.
    const full = setup(Array.from({ length: WOO_ORDERS_PER_PAGE }, (_, i) => rawOrder(i + 1)));
    expect((await ordersChangedSince(access, null, full.call)).more).toBe(true);
  });

  it('refuses a store that ignores modified_after (before WooCommerce 5.8), so its whole history is never imported', async () => {
    const t = setup([rawOrder(1, { date_modified_gmt: '2024-01-01T00:00:00' })]);
    await expect(ordersChangedSince(access, new Date('2026-11-09T08:00:00Z'), t.call)).rejects.toMatchObject({ message: expect.stringMatching(/needs WooCommerce 5\.8/), retryable: false });
  });

  it('refuses an answer that is not a list of orders, or an order without its dates or line totals', async () => {
    await expect(ordersChangedSince(access, null, setup({ orders: [] }).call)).rejects.toThrow(/list of orders/);
    await expect(ordersChangedSince(access, null, setup([rawOrder(1, { date_modified_gmt: null })]).call)).rejects.toThrow(/without its id, dates or lines/);
    await expect(ordersChangedSince(access, null, setup([rawOrder(1, { line_items: [{ sku: 'A', quantity: 1, total: 'x', total_tax: '0' }] })]).call)).rejects.toThrow(/without its quantity or totals/);
  });
});

describe('skipReason and lineAmounts', () => {
  const order = (over: Partial<WooOrder> = {}): WooOrder => ({
    id: 1,
    number: '1',
    status: 'processing',
    createdVia: 'checkout',
    paymentMethod: 'cod',
    currency: 'INR',
    createdAt: '2026-11-09T08:00:00.000Z',
    modifiedAt: '2026-11-09T08:00:00.000Z',
    customerId: 0,
    billing: { firstName: '', lastName: '', company: '', email: null, phone: null },
    lines: [{ sku: 'A', name: 'A', quantity: 1, total: 100, totalTax: 18 }],
    ...over,
  });

  it('skips orders SoftdigitIMS made, statuses that are not a sale, and orders with no line with a SKU', () => {
    expect(skipReason(order())).toBeNull();
    expect(skipReason(order({ createdVia: 'softdigit-ims' }))).toBe('made by SoftdigitIMS');
    // Before WooCommerce 9.9 a REST order's created_via is always "rest-api": the payment method says it.
    expect(skipReason(order({ createdVia: 'rest-api', paymentMethod: 'softdigit-ims' }))).toBe('made by SoftdigitIMS');
    expect(skipReason(order({ status: 'refunded' }))).toBe('status refunded');
    expect(skipReason(order({ lines: [{ sku: null, name: 'Gift wrap', quantity: 1, total: 20, totalTax: 0 }] }))).toBe('no line with a SKU');
  });

  it('prices a line before tax per unit, with its tax over its total as the rate', () => {
    expect(lineAmounts({ sku: 'A', name: 'A', quantity: 2, total: 360, totalTax: 64.8 })).toEqual({ unitPrice: 180, taxRate: 0.18 });
    // Rounding in the store's tax: the whole percent it is that close to.
    expect(lineAmounts({ sku: 'A', name: 'A', quantity: 3, total: 3.33, totalTax: 0.6 })).toEqual({ unitPrice: 1.11, taxRate: 0.18 });
    // A rate that is not a whole percent stays as it is.
    expect(lineAmounts({ sku: 'A', name: 'A', quantity: 1, total: 100, totalTax: 6.25 })).toEqual({ unitPrice: 100, taxRate: 0.0625 });
    expect(lineAmounts({ sku: 'A', name: 'A', quantity: 1, total: 0, totalTax: 0 })).toEqual({ unitPrice: 0, taxRate: 0 });
  });
});
