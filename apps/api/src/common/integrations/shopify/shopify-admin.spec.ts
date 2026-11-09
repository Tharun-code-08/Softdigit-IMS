import { DEFAULT_EGRESS_LIMITS, EgressBlockedError, type EgressPolicy } from '@/common/net/safe-egress';
import { SHOPIFY_API_VERSION, SHOPIFY_STORE_URL, ShopifyError, shopifyGraphql, userErrorsDetail, type ShopifyAccess } from './shopify-admin';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['*.myshopify.com'] };
const resolve = async () => [{ address: '23.227.38.65', family: 4 }];
const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function setup(replies: Response[], opts: { refresh?: boolean; tokenError?: Error & { retryable?: boolean } } = {}) {
  const fetch = jest.fn(async () => replies.shift() ?? reply(500, {}));
  let n = 0;
  const token = jest.fn(async () => {
    if (opts.tokenError) throw opts.tokenError;
    n += 1;
    return `shpat_token_${n}`;
  });
  const dropToken = jest.fn();
  const access: ShopifyAccess = { storeUrl: 'https://acme-store.myshopify.com', token, ...(opts.refresh ? { dropToken } : {}) };
  const call = (p: EgressPolicy = policy) => shopifyGraphql<{ shop: { name: string } }>(access, 'query { shop { name } }', { a: 1 }, { policy: p, deps: { resolve, fetch: fetch as never }, purpose: 'test' });
  return { fetch, token, dropToken, call };
}

const failure = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as ShopifyError);

describe('shopifyGraphql', () => {
  it("posts the document to the store's endpoint for the pinned version, with the token in X-Shopify-Access-Token", async () => {
    const { fetch, call } = setup([reply(200, { data: { shop: { name: 'Acme' } }, extensions: { cost: { requestedQueryCost: 1 } } })]);
    await expect(call()).resolves.toEqual({ shop: { name: 'Acme' } });
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, { method: string; headers: Record<string, string>; body: string; redirect: string }];
    expect(String(url)).toBe(`https://acme-store.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: { 'X-Shopify-Access-Token': 'shpat_token_1', 'content-type': 'application/json' } });
    expect(JSON.parse(init.body)).toEqual({ query: 'query { shop { name } }', variables: { a: 1 } });
  });

  it('checks the store against the egress allowlist before the token is revealed', async () => {
    const { fetch, token, call } = setup([]);
    await expect(call({ ...policy, allowedHosts: ['hooks.example.com'] })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(token).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['throttling (THROTTLED)', reply(200, { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] }), true, 'THROTTLED'],
    ["Shopify's own error", reply(200, { errors: [{ message: 'Internal error', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] }), true, 'INTERNAL_SERVER_ERROR'],
    ['a missing access scope', reply(200, { errors: [{ message: 'Access denied for shop field.', extensions: { code: 'ACCESS_DENIED' } }] }), false, 'ACCESS_DENIED'],
    ['a query over the cost limit', reply(200, { errors: [{ message: 'Query cost is 2003', extensions: { code: 'MAX_COST_EXCEEDED' } }] }), false, 'MAX_COST_EXCEEDED'],
    ['HTTP 429', reply(429, { errors: 'Throttled' }), true, '429'],
    ['HTTP 503', reply(503, 'unavailable'), true, '503'],
    ['a locked shop (423)', reply(423, { errors: 'This shop is unavailable' }), true, '423'],
    ['a frozen shop (402)', reply(402, { errors: 'Payment Required' }), false, '402'],
    ['a forbidden shop (403)', reply(403, { errors: 'User does not have access' }), false, '403'],
    ['a wrong store (404)', reply(404, { errors: 'Not Found' }), false, '404'],
  ])('reports %s, retryable only when it may pass later', async (_label, answer, retryable, code) => {
    const err = await failure(setup([answer]).call());
    expect(err).toBeInstanceOf(ShopifyError);
    expect(err).toMatchObject({ retryable, code });
  });

  it('retries a refused token once with a fresh one when the connection can get one, and not otherwise', async () => {
    const refreshing = setup([reply(401, { errors: '[API] Invalid API key or access token' }), reply(200, { data: { shop: { name: 'Acme' } } })], { refresh: true });
    await expect(refreshing.call()).resolves.toEqual({ shop: { name: 'Acme' } });
    expect(refreshing.dropToken).toHaveBeenCalledTimes(1);
    expect((refreshing.fetch.mock.calls[1] as unknown as [URL, { headers: Record<string, string> }])[1].headers['X-Shopify-Access-Token']).toBe('shpat_token_2');

    const fixed = setup([reply(401, {})]);
    await expect(failure(fixed.call())).resolves.toMatchObject({ retryable: false, code: '401', message: expect.stringMatching(/refused the access token/) });
    expect(fixed.fetch).toHaveBeenCalledTimes(1);
  });

  it('retries network trouble and token-endpoint trouble the endpoint says may pass, never a non-JSON answer', async () => {
    const network = setup([]);
    network.fetch.mockRejectedValueOnce(new Error('ECONNRESET'));
    await expect(failure(network.call())).resolves.toMatchObject({ retryable: true });

    const tokenDown = Object.assign(new Error('token endpoint answered HTTP 503'), { retryable: true });
    await expect(failure(setup([], { tokenError: tokenDown }).call())).resolves.toMatchObject({ retryable: true, message: 'access token: token endpoint answered HTTP 503' });

    await expect(failure(setup([reply(200, '<html>')]).call())).resolves.toMatchObject({ retryable: false, message: 'Shopify did not answer JSON' });
    await expect(failure(setup([reply(200, { data: null })]).call())).resolves.toMatchObject({ retryable: false });
  });
});

describe('Shopify connection settings', () => {
  it("takes only a store's admin domain", () => {
    for (const ok of ['https://acme.myshopify.com', 'https://acme-store-2.myshopify.com/']) expect(SHOPIFY_STORE_URL.test(ok)).toBe(true);
    for (const bad of ['http://acme.myshopify.com', 'https://acme.myshopify.com/admin', 'https://shop.acme.com', 'https://acme.myshopify.com.evil.test', 'https://-acme.myshopify.com']) {
      expect(SHOPIFY_STORE_URL.test(bad)).toBe(false);
    }
  });

  it('describes userErrors on one line', () => {
    expect(userErrorsDetail([])).toBeNull();
    expect(userErrorsDetail([{ code: 'INVALID_LOCATION', message: 'The specified location could not be found.', field: ['input', 'quantities', '0', 'locationId'] }])).toBe(
      'INVALID_LOCATION: The specified location could not be found. (input.quantities.0.locationId)',
    );
  });
});
