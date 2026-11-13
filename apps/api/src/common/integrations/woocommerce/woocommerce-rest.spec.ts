import { DEFAULT_EGRESS_LIMITS, EgressBlockedError, type EgressPolicy } from '@/common/net/safe-egress';
import { WOO_API_PATH, wooApiUrl, WooError, wooRequest, wooStoreSummary, type WooAccess } from './woocommerce-rest';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['shop.example.com'] };
const resolve = async () => [{ address: '93.184.216.34', family: 4 }];
const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function setup(replies: Response[], opts: { storeUrl?: string; credentialsError?: Error } = {}) {
  const fetch = jest.fn(async (_url: unknown, _init?: unknown) => replies.shift() ?? reply(500, {}));
  const credentials = jest.fn(async () => {
    if (opts.credentialsError) throw opts.credentialsError;
    return { key: 'ck_live_1', secret: 'cs_live_2' };
  });
  const access: WooAccess = { storeUrl: opts.storeUrl ?? 'https://shop.example.com', credentials };
  const call = { policy, deps: { resolve, fetch: fetch as never }, purpose: 'test' };
  return { fetch, credentials, access, call };
}

const failure = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as WooError);
const init = (fetch: jest.Mock, n = 0) => fetch.mock.calls[n][1] as { method: string; headers: Record<string, string>; body?: string; redirect: string };

describe('wooApiUrl', () => {
  it("puts v3 under the store's address, keeping a WordPress path, and sends lists comma-separated", () => {
    expect(wooApiUrl('https://shop.example.com/', '/products', { sku: 'A 1', per_page: 1, skip: undefined })).toBe(`https://shop.example.com${WOO_API_PATH}/products?sku=A+1&per_page=1`);
    expect(wooApiUrl('https://example.com/store', '/orders', { status: ['processing', 'completed'] })).toBe('https://example.com/store/wp-json/wc/v3/orders?status=processing%2Ccompleted');
  });
});

describe('wooRequest', () => {
  it('sends the key as HTTP Basic credentials, never in the URL, and reads the totals WordPress reports', async () => {
    const { fetch, access, call } = setup([reply(200, [{ id: 7 }], { 'X-WP-Total': '42', 'X-WP-TotalPages': '42' })]);
    await expect(wooRequest<unknown[]>(access, 'GET', '/products', { query: { per_page: 1 } }, call)).resolves.toEqual({ data: [{ id: 7 }], status: 200, total: 42, totalPages: 42 });
    const url = String(fetch.mock.calls[0][0]);
    expect(url).toBe('https://shop.example.com/wp-json/wc/v3/products?per_page=1');
    expect(url).not.toMatch(/consumer_|ck_|cs_/);
    expect(init(fetch)).toMatchObject({ method: 'GET', redirect: 'manual', headers: { Authorization: `Basic ${Buffer.from('ck_live_1:cs_live_2').toString('base64')}` } });
    expect(init(fetch).body).toBeUndefined();
  });

  it('POSTs JSON for a create or an update, and counts a 201 as done', async () => {
    const { fetch, access, call } = setup([reply(201, { id: 9, status: 'completed' })]);
    await expect(wooRequest(access, 'POST', '/orders/9', { body: { status: 'completed' } }, call)).resolves.toMatchObject({ data: { id: 9 }, status: 201, total: null });
    expect(init(fetch)).toMatchObject({ method: 'POST', body: '{"status":"completed"}', headers: { 'content-type': 'application/json' } });
  });

  it('checks the store against the egress allowlist before the key is revealed', async () => {
    const { fetch, credentials, access, call } = setup([]);
    await expect(wooRequest(access, 'GET', '/products', {}, { ...call, policy: { ...policy, allowedHosts: ['hooks.example.com'] } })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(credentials).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports WordPress's error code and message, and what may be retried", async () => {
    const { access, call } = setup([
      reply(401, { code: 'woocommerce_rest_authentication_error', message: 'Consumer key is invalid.', data: { status: 401 } }),
      reply(400, { code: 'woocommerce_rest_product_invalid_id', message: '<b>Invalid</b> ID.', data: { status: 400 } }),
      reply(404, '<html><body>Page not found</body></html>'),
      reply(429, ''),
      reply(503, '<html>maintenance</html>'),
      reply(501, 'Method Not Implemented'),
    ]);
    const send = () => failure(wooRequest(access, 'GET', '/products', {}, call));
    expect(await send()).toMatchObject({ message: 'woocommerce_rest_authentication_error: Consumer key is invalid.', retryable: false, status: 401, code: 'woocommerce_rest_authentication_error' });
    expect(await send()).toMatchObject({ message: 'woocommerce_rest_product_invalid_id: Invalid ID.', retryable: false, status: 400 });
    expect(await send()).toMatchObject({ message: expect.stringMatching(/^not found \(HTTP 404\): check the store URL; .*pretty permalinks/), retryable: false });
    expect(await send()).toMatchObject({ message: 'throttled (HTTP 429)', retryable: true });
    expect(await send()).toMatchObject({ message: 'the store failed (HTTP 503)', retryable: true });
    expect(await send()).toMatchObject({ message: 'the server refused the request method (HTTP 501)', retryable: false });
  });

  it('treats network trouble as retryable, and a redirect or an answer that is not JSON as a setup problem', async () => {
    const { fetch, access, call } = setup([
      new Response(null, { status: 301, headers: { location: 'https://www.shop.example.com/wp-json/wc/v3/products' } }),
      reply(200, '<!doctype html><title>Shop</title>'),
    ]);
    expect(await failure(wooRequest(access, 'GET', '/products', {}, call))).toMatchObject({ message: expect.stringMatching(/not followed.*as WordPress serves it/), retryable: false });
    expect(await failure(wooRequest(access, 'GET', '/products', {}, call))).toMatchObject({ message: expect.stringMatching(/did not answer JSON \(HTTP 200\)/), retryable: false });
    fetch.mockRejectedValueOnce(new Error('connect ETIMEDOUT'));
    expect(await failure(wooRequest(access, 'GET', '/products', {}, call))).toMatchObject({ message: 'connect ETIMEDOUT', retryable: true });
  });

  it('fails without a request when the key cannot be had or cannot be sent', async () => {
    const missing = setup([], { credentialsError: new Error('secret WOO_KEY not found') });
    expect(await failure(wooRequest(missing.access, 'GET', '/products', {}, missing.call))).toMatchObject({ message: 'API key: secret WOO_KEY not found', retryable: false });
    const colon = setup([]);
    colon.credentials.mockResolvedValueOnce({ key: 'ck:1', secret: 's' });
    expect(await failure(wooRequest(colon.access, 'GET', '/products', {}, colon.call))).toMatchObject({ message: expect.stringMatching(/cannot hold ":"/) });
    expect(missing.fetch).not.toHaveBeenCalled();
    expect(colon.fetch).not.toHaveBeenCalled();
  });
});

describe('wooStoreSummary', () => {
  it("reads the products and orders the key can see, and the store's currency", async () => {
    const { fetch, access, call } = setup([reply(200, [{}], { 'x-wp-total': '120' }), reply(200, [{}], { 'x-wp-total': '7' }), reply(200, { code: 'INR', name: 'Indian rupee' })]);
    await expect(wooStoreSummary(access, call)).resolves.toEqual({ products: 120, orders: 7, currency: 'INR' });
    expect(fetch.mock.calls.map((c) => new URL(String(c[0])).pathname)).toEqual(['/wp-json/wc/v3/products', '/wp-json/wc/v3/orders', '/wp-json/wc/v3/data/currencies/current']);
  });

  it("passes without a currency when the key's user may not read settings, and fails when it cannot read orders", async () => {
    const forbidden = reply(403, { code: 'woocommerce_rest_cannot_view', message: 'Sorry, you cannot list resources.', data: { status: 403 } });
    const noCurrency = setup([reply(200, []), reply(200, []), forbidden.clone()]);
    await expect(wooStoreSummary(noCurrency.access, noCurrency.call)).resolves.toEqual({ products: null, orders: null, currency: null });
    const noOrders = setup([reply(200, [], { 'x-wp-total': '0' }), forbidden]);
    expect(await failure(wooStoreSummary(noOrders.access, noOrders.call))).toMatchObject({ status: 403, message: 'woocommerce_rest_cannot_view: Sorry, you cannot list resources.' });
  });
});
