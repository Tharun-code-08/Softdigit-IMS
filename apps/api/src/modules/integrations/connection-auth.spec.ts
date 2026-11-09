import { EgressBlockedError, type EgressPolicy } from '../../common/net/safe-egress';
import {
  bearerToken,
  ConnectionAuthError,
  OAuthTokenCache,
  OAuthTokenError,
  shopifyAccessToken,
  validateConnectionAuth,
  type OAuthClientCredentials,
  type ShopifyClientCredentials,
} from './connection-auth';

const AUTH: OAuthClientCredentials = {
  type: 'oauth2_client_credentials',
  tokenUrl: 'https://login.erp.example.com/oauth/token',
  clientId: 'softdigit app',
  clientSecret: '{{secret:ERP_CLIENT_SECRET}}',
  scope: 'orders.write',
};
const policy: EgressPolicy = { allowedHosts: ['login.erp.example.com'], timeoutMs: 1000, maxBodyBytes: 65536, maxHeaders: 20, maxHeaderValueBytes: 1024, maxRedirects: 3 };
const resolve = async () => [{ address: '93.184.216.34', family: 4 }];
const json = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

function setup(responses: Response[], now = { t: 1_000_000 }) {
  const fetch = jest.fn(async () => responses.shift() ?? json(500, {}));
  const reveal = jest.fn(async (name: string) => (name === 'ERP_CLIENT_SECRET' ? 's3cr3t&value' : `value-of-${name}`));
  const cache = new OAuthTokenCache(() => now.t);
  const used: string[] = [];
  const get = (auth: OAuthClientCredentials = AUTH) => bearerToken(cache, { cacheKey: 'co:conn:1', auth, reveal, policy, deps: { resolve, fetch: fetch as never }, used });
  return { fetch, reveal, cache, used, get, now };
}

describe('validateConnectionAuth', () => {
  it('accepts client credentials with the secret as a vault reference, and nothing else', () => {
    expect(validateConnectionAuth({ ...AUTH })).toEqual(AUTH);
    expect(validateConnectionAuth(null)).toBeNull();
    expect(validateConnectionAuth(undefined)).toBeNull();
    const code = (auth: unknown) => {
      try {
        validateConnectionAuth(auth);
        return 'ok';
      } catch (err) {
        return (err as ConnectionAuthError).code;
      }
    };
    expect(code({ ...AUTH, clientSecret: 's3cr3t' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...AUTH, clientSecret: 'x {{secret:A}}' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...AUTH, tokenUrl: 'https://login.erp.example.com/token?client_secret=abc' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...AUTH, tokenUrl: 'http://login.erp.example.com/token' })).toBe('BAD_AUTH');
    expect(code({ ...AUTH, type: 'password' })).toBe('BAD_AUTH');
    expect(code({ ...AUTH, extra: 1 })).toBe('BAD_AUTH');
    expect(code({ ...AUTH, clientId: '' })).toBe('BAD_AUTH');
    expect(code('oauth')).toBe('BAD_AUTH');
  });

  it("accepts Shopify's client credentials: an id, and the secret as a vault reference, and nothing else", () => {
    const shopify = { type: 'shopify_client_credentials', clientId: 'a1b2c3', clientSecret: '{{secret:SHOPIFY_CLIENT_SECRET}}' };
    expect(validateConnectionAuth({ ...shopify })).toEqual(shopify);
    const code = (auth: unknown) => {
      try {
        validateConnectionAuth(auth);
        return 'ok';
      } catch (err) {
        return (err as ConnectionAuthError).code;
      }
    };
    expect(code({ ...shopify, clientSecret: 'shpss_plain' })).toBe('PLAINTEXT_CREDENTIAL');
    // The token endpoint is the store's own: none is taken, nor a scope (the token carries what the store granted).
    expect(code({ ...shopify, tokenUrl: 'https://login.example.com/token' })).toBe('BAD_AUTH');
    expect(code({ ...shopify, scope: 'read_products' })).toBe('BAD_AUTH');
    expect(code({ ...shopify, clientId: ' ' })).toBe('BAD_AUTH');
  });

  it("accepts a WooCommerce API key only as two vault references, and nothing else", () => {
    const woo = { type: 'woocommerce_api_key', consumerKey: '{{secret:WOO_KEY}}', consumerSecret: ' {{secret:WOO_SECRET}} ' };
    expect(validateConnectionAuth({ ...woo })).toEqual({ ...woo, consumerSecret: '{{secret:WOO_SECRET}}' });
    const code = (auth: unknown) => {
      try {
        validateConnectionAuth(auth);
        return 'ok';
      } catch (err) {
        return (err as ConnectionAuthError).code;
      }
    };
    // The key is half of what authenticates a request: neither part is taken in plain text.
    expect(code({ ...woo, consumerKey: 'ck_0123456789abcdef' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...woo, consumerSecret: 'cs_0123456789abcdef' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...woo, consumerSecret: undefined })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...woo, clientId: 'x' })).toBe('BAD_AUTH');
  });
});

describe('shopifyAccessToken', () => {
  const SHOPIFY: ShopifyClientCredentials = { type: 'shopify_client_credentials', clientId: 'a1b2c3', clientSecret: '{{secret:SHOPIFY_CLIENT_SECRET}}' };
  const shopifyPolicy: EgressPolicy = { ...policy, allowedHosts: ['*.myshopify.com'] };
  function shopifySetup(responses: Response[], now = { t: 1_000_000 }, storePolicy = shopifyPolicy) {
    const fetch = jest.fn(async () => responses.shift() ?? json(500, {}));
    const reveal = jest.fn(async () => 'shpss_s3cr3t');
    const cache = new OAuthTokenCache(() => now.t);
    const used: string[] = [];
    const get = () =>
      shopifyAccessToken(cache, { cacheKey: 'co:shop:1', auth: SHOPIFY, storeUrl: 'https://acme.myshopify.com', reveal, policy: storePolicy, deps: { resolve, fetch: fetch as never }, used });
    return { fetch, reveal, used, get, now };
  }

  it("asks the store's token endpoint with the id and secret in the form body, then reuses the token for its 24 hours", async () => {
    const { fetch, get, used, now } = shopifySetup([
      json(200, { access_token: 'shpat_1', scope: 'read_products,write_inventory', expires_in: 86399 }),
      json(200, { access_token: 'shpat_2', scope: 'read_products', expires_in: 86399 }),
    ]);
    expect(await get()).toBe('shpat_1');
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, { method: string; headers: Record<string, string>; body: string }];
    expect(String(url)).toBe('https://acme.myshopify.com/admin/oauth/access_token');
    expect(init.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({ grant_type: 'client_credentials', client_id: 'a1b2c3', client_secret: 'shpss_s3cr3t' });
    expect(init.headers.Authorization).toBeUndefined();
    expect(used).toEqual(expect.arrayContaining(['shpss_s3cr3t', 'shpat_1']));

    now.t += 23 * 3600 * 1000;
    expect(await get()).toBe('shpat_1');
    now.t += 3600 * 1000; // within a minute of the 24 hours
    expect(await get()).toBe('shpat_2');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('checks the store against the egress allowlist before revealing the secret, and says why a grant was refused', async () => {
    const blocked = shopifySetup([], undefined, { ...policy, allowedHosts: ['hooks.example.com'] });
    await expect(blocked.get()).rejects.toBeInstanceOf(EgressBlockedError);
    expect(blocked.reveal).not.toHaveBeenCalled();

    // A store outside the app's organization: the grant only works for stores of the same organization.
    const refused = await shopifySetup([json(400, { error: 'shop_not_permitted', error_description: 'Client credentials cannot be performed on this shop.' })])
      .get()
      .catch((e: unknown) => e as OAuthTokenError);
    expect(refused).toMatchObject({ message: 'token endpoint answered HTTP 400 (shop_not_permitted)', retryable: false });
  });
});

describe('bearerToken', () => {
  it('asks the token endpoint with HTTP Basic client authentication, then reuses the token until shortly before it expires', async () => {
    const { fetch, reveal, get, used, now } = setup([
      json(200, { access_token: 'tok-1', token_type: 'Bearer', expires_in: 3600 }),
      json(200, { access_token: 'tok-2', token_type: 'bearer', expires_in: 3600 }),
    ]);
    expect(await get()).toBe('tok-1');
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, { method: string; headers: Record<string, string>; body: string; redirect: string }];
    expect(String(url)).toBe(AUTH.tokenUrl);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(init.body).toBe('grant_type=client_credentials&scope=orders.write');
    // RFC 6749 §2.3.1: id and secret are form-encoded, then joined and base64-encoded.
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from('softdigit+app:s3cr3t%26value').toString('base64')}`);
    expect(reveal).toHaveBeenCalledWith('ERP_CLIENT_SECRET');
    expect(used).toEqual(expect.arrayContaining(['s3cr3t&value', 'tok-1']));

    expect(await get()).toBe('tok-1');
    expect(fetch).toHaveBeenCalledTimes(1);
    now.t += (3600 - 30) * 1000; // within a minute of expiry: fetch a new one
    expect(await get()).toBe('tok-2');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('checks the token endpoint against the egress allowlist before revealing any secret', async () => {
    const { fetch, reveal, get } = setup([]);
    await expect(get({ ...AUTH, tokenUrl: 'https://evil.example.net/token' })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(reveal).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports what the endpoint answered without the credentials, and retries only what may succeed later', async () => {
    const failure = async (res: Response) => setup([res]).get().catch((e: unknown) => e as OAuthTokenError);
    // The OAuth error code says why; a description or anything else in the answer is not echoed.
    const unauthorized = await failure(json(401, { error: 'invalid_client', error_description: 'Client secret s3cr3t&value is wrong' }));
    expect(unauthorized).toMatchObject({ message: 'token endpoint answered HTTP 401 (invalid_client)', retryable: false });
    expect(await failure(json(400, { error: 'Not a <code>' }))).toMatchObject({ message: 'token endpoint answered HTTP 400' });
    expect(await failure(json(503, 'down'))).toMatchObject({ retryable: true });
    expect(await failure(json(429, {}))).toMatchObject({ retryable: true });
    expect(await failure(json(200, 'not json'))).toMatchObject({ message: 'token endpoint did not answer JSON', retryable: false });
    expect(await failure(json(200, { token_type: 'Bearer' }))).toMatchObject({ message: 'token endpoint gave no access_token' });
    expect(await failure(json(200, { access_token: 't', token_type: 'mac' }))).toMatchObject({ message: expect.stringContaining('not a Bearer token') });
    // A redirect is not followed (it would resend the credentials), and is not retried.
    const redirected = await failure(new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/token' } }));
    expect(redirected).toMatchObject({ retryable: false, message: expect.stringContaining('not followed') });
    expect(JSON.stringify([unauthorized, redirected])).not.toContain('s3cr3t');
  });

  it('does not cache a token that would expire within the margin', async () => {
    const { fetch, get } = setup([
      json(200, { access_token: 'short', token_type: 'Bearer', expires_in: 30 }),
      json(200, { access_token: 'next', token_type: 'Bearer', expires_in: 30 }),
    ]);
    expect(await get()).toBe('short');
    expect(await get()).toBe('next');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('forgets a token when asked, so the next call fetches a fresh one', async () => {
    const { fetch, cache, get } = setup([
      json(200, { access_token: 'tok-1', token_type: 'Bearer', expires_in: 3600 }),
      json(200, { access_token: 'tok-2', token_type: 'Bearer', expires_in: 3600 }),
    ]);
    expect(await get()).toBe('tok-1');
    cache.delete('co:conn:1');
    expect(await get()).toBe('tok-2');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
