import { DEFAULT_EGRESS_LIMITS, type EgressPolicy } from '@/common/net/safe-egress';
import { createInvoiceOrder, findOwnOrder, setOrderStatus, storeCalculatesTaxes, WOO_CLOCK_MARGIN_MS, WOO_INVOICE_META, WOO_SEARCH_PAGES, type WooInvoiceOrder } from './woocommerce-invoice-orders';
import type { WooAccess } from './woocommerce-rest';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['shop.example.com'] };
const access: WooAccess = { storeUrl: 'https://shop.example.com', credentials: async () => ({ key: 'ck_1', secret: 'cs_2' }) };
const INVOICE = '00000000-0000-4000-8000-0000000000f1';

function setup(replies: { status: number; body: unknown; headers?: Record<string, string> }[]) {
  const queue = [...replies];
  const fetch = jest.fn(async (_url: unknown, _init?: unknown) => {
    const r = queue.length > 1 ? queue.shift()! : queue[0];
    return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers ?? {} });
  });
  const call = { policy, deps: { resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }, purpose: 'test' };
  const sent = (n = 0) => {
    const [url, init] = fetch.mock.calls[n] as unknown as [string, { method: string; body?: string }];
    const u = new URL(String(url));
    return { method: init.method, path: u.pathname.replace('/wp-json/wc/v3', ''), query: Object.fromEntries(u.searchParams), body: init.body ? JSON.parse(init.body) : null };
  };
  return { fetch, call, sent };
}

const invoice = (over: Partial<WooInvoiceOrder> = {}): WooInvoiceOrder => ({
  invoiceId: INVOICE,
  invoiceNumber: 'INV-0042',
  invoiceDate: '2026-11-09',
  currency: 'INR',
  customerName: 'Asha Rao',
  paid: false,
  lines: [
    { kind: 'product', productId: 70, variationId: 77, quantity: 2, subtotal: '200.00', total: '180.00' },
    { kind: 'fee', name: 'Gift wrap (WRAP-1)', total: '20.00' },
  ],
  tax: '36.00',
  storeTaxes: true,
  ...over,
});

describe('createInvoiceOrder', () => {
  it('makes an order on hold with the invoice in its meta, products under the Zero rate class, and the tax as a fee', async () => {
    const t = setup([{ status: 201, body: { id: 501, number: '501', status: 'on-hold', total: '236.00' } }]);
    await expect(createInvoiceOrder(access, invoice(), t.call)).resolves.toEqual({ id: 501, number: '501', status: 'on-hold', total: 236 });
    expect(t.sent()).toEqual({
      method: 'POST',
      path: '/orders',
      query: {},
      body: {
        status: 'on-hold',
        created_via: 'softdigit-ims',
        currency: 'INR',
        payment_method: 'softdigit-ims',
        payment_method_title: 'SoftdigitIMS invoice',
        transaction_id: 'INV-0042',
        // No email: WooCommerce writes to a customer only at the billing email.
        billing: { first_name: 'Asha Rao' },
        line_items: [{ product_id: 70, variation_id: 77, quantity: 2, subtotal: '200.00', total: '180.00', tax_class: 'zero-rate' }],
        fee_lines: [
          { name: 'Gift wrap (WRAP-1)', total: '20.00', tax_status: 'none' },
          { name: 'Tax', total: '36.00', tax_status: 'none' },
        ],
        meta_data: [
          { key: WOO_INVOICE_META, value: INVOICE },
          { key: 'softdigit_ims_invoice_number', value: 'INV-0042' },
          { key: 'softdigit_ims_invoice_date', value: '2026-11-09' },
        ],
      },
    });
  });

  it('completes a paid invoice at once, and leaves tax classes alone where the store calculates none', async () => {
    const t = setup([{ status: 201, body: { id: 502, number: '502', status: 'completed', total: '200.00' } }]);
    await createInvoiceOrder(access, invoice({ paid: true, storeTaxes: false, tax: '0.00', lines: [{ kind: 'product', productId: 9, quantity: 1, subtotal: '200.00', total: '200.00' }] }), t.call);
    expect(t.sent().body).toMatchObject({ status: 'completed', line_items: [{ product_id: 9, quantity: 1, subtotal: '200.00', total: '200.00' }], fee_lines: [] });
    expect(t.sent().body.line_items[0]).not.toHaveProperty('tax_class');
    expect(t.sent().body.line_items[0]).not.toHaveProperty('variation_id');
  });
});

describe('findOwnOrder', () => {
  it('looks among the orders made since the claim, less a margin for the clock, for its invoice id and payment method', async () => {
    const t = setup([
      {
        status: 200,
        body: [
          { id: 1, number: '1', status: 'processing', payment_method: 'cod', meta_data: [{ key: WOO_INVOICE_META, value: INVOICE }] },
          { id: 2, number: '2', status: 'on-hold', payment_method: 'softdigit-ims', meta_data: [{ key: WOO_INVOICE_META, value: 'another' }] },
          { id: 3, number: '3', status: 'on-hold', payment_method: 'softdigit-ims', meta_data: [{ key: 'x', value: 1 }, { key: WOO_INVOICE_META, value: INVOICE }] },
        ],
        headers: { 'x-wp-totalpages': '1' },
      },
    ]);
    const since = new Date('2026-11-09T08:00:00Z');
    await expect(findOwnOrder(access, INVOICE, since, t.call)).resolves.toEqual({ id: 3, number: '3', status: 'on-hold' });
    expect(t.sent().query).toMatchObject({
      created_via: 'softdigit-ims',
      after: new Date(since.getTime() - WOO_CLOCK_MARGIN_MS).toISOString().slice(0, 19),
      dates_are_gmt: 'true',
      orderby: 'date',
      order: 'asc',
      per_page: '100',
      _fields: 'id,number,status,payment_method,meta_data',
    });
  });

  it('reads on through a store that ignores created_via, and stops when there are no more pages or at its limit', async () => {
    const page = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, payment_method: 'cod', meta_data: [] }));
    const none = setup([{ status: 200, body: page, headers: { 'x-wp-totalpages': '2' } }, { status: 200, body: page.slice(0, 3), headers: { 'x-wp-totalpages': '2' } }]);
    await expect(findOwnOrder(access, INVOICE, new Date(), none.call)).resolves.toBeNull();
    expect(none.fetch).toHaveBeenCalledTimes(2);
    const endless = setup([{ status: 200, body: page, headers: { 'x-wp-totalpages': '50' } }]);
    await expect(findOwnOrder(access, INVOICE, new Date(), endless.call)).resolves.toBeNull();
    expect(endless.fetch).toHaveBeenCalledTimes(WOO_SEARCH_PAGES);
  });
});

describe('order status and the store tax setting', () => {
  it('moves the order on with a POST, as WooCommerce takes it for an update', async () => {
    const t = setup([{ status: 200, body: { id: 501, number: '501', status: 'cancelled' } }]);
    await expect(setOrderStatus(access, 501, 'cancelled', t.call)).resolves.toEqual({ id: 501, number: '501', status: 'cancelled' });
    expect(t.sent()).toMatchObject({ method: 'POST', path: '/orders/501', body: { status: 'cancelled' } });
  });

  it("reads Enable taxes, and takes a key that may not read settings to mean yes", async () => {
    await expect(storeCalculatesTaxes(access, setup([{ status: 200, body: { id: 'woocommerce_calc_taxes', value: 'no' } }]).call)).resolves.toBe(false);
    await expect(storeCalculatesTaxes(access, setup([{ status: 200, body: { id: 'woocommerce_calc_taxes', value: 'yes' } }]).call)).resolves.toBe(true);
    await expect(storeCalculatesTaxes(access, setup([{ status: 403, body: { code: 'woocommerce_rest_cannot_view', message: 'Sorry.' } }]).call)).resolves.toBe(true);
    await expect(storeCalculatesTaxes(access, setup([{ status: 503, body: {} }]).call)).rejects.toMatchObject({ retryable: true });
  });
});
