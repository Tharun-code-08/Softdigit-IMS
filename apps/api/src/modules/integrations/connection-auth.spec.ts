import { generateKeyPairSync, createVerify } from 'crypto';
import { EgressBlockedError, type EgressPolicy } from '../../common/net/safe-egress';
import {
  bearerToken,
  ConnectionAuthError,
  googlePrivateKey,
  googleServiceAccountToken,
  type GoogleServiceAccount,
  OAuthTokenCache,
  OAuthTokenError,
  shopifyAccessToken,
  validateConnectionAuth,
  zohoAccessToken,
  zohoExchangeGrant,
  type OAuthClientCredentials,
  type ShopifyClientCredentials,
  type ZohoOAuth,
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

  it("accepts a mailbox's sign-in: its user name, and the password as a vault reference, and nothing else", () => {
    const smtp = { type: 'smtp_login', username: ' billing@example.com ', password: ' {{secret:SMTP_PASSWORD}} ' };
    expect(validateConnectionAuth({ ...smtp })).toEqual({ type: 'smtp_login', username: 'billing@example.com', password: '{{secret:SMTP_PASSWORD}}' });
    const code = (auth: unknown) => {
      try {
        validateConnectionAuth(auth);
        return 'ok';
      } catch (err) {
        return (err as ConnectionAuthError).code;
      }
    };
    expect(code({ ...smtp, password: 'app-pass-1234' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...smtp, password: undefined })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...smtp, username: '' })).toBe('BAD_AUTH');
    // A line break in the user name would add a command to the session.
    expect(code({ ...smtp, username: `billing@example.com${String.fromCharCode(13, 10)}RCPT TO:<x@evil.test>` })).toBe('BAD_AUTH');
    expect(code({ ...smtp, host: 'smtp.example.com' })).toBe('BAD_AUTH');
    // Every type a connection may carry is named when another is given.
    expect(() => validateConnectionAuth({ type: 'password' })).toThrow(
      'auth.type must be "oauth2_client_credentials", "shopify_client_credentials", "woocommerce_api_key", "zoho_oauth", "smtp_login", "razorpay_api_key" or "google_service_account"',
    );
  });

  it('accepts a Razorpay key: its id plain or from the vault, and the secret as a vault reference only', () => {
    const rzp = { type: 'razorpay_api_key', keyId: ' rzp_live_AbCdEf123456 ', keySecret: ' {{secret:RAZORPAY_SECRET}} ' };
    expect(validateConnectionAuth({ ...rzp })).toEqual({ type: 'razorpay_api_key', keyId: 'rzp_live_AbCdEf123456', keySecret: '{{secret:RAZORPAY_SECRET}}' });
    expect(validateConnectionAuth({ ...rzp, keyId: '{{secret:RAZORPAY_KEY_ID}}' })).toMatchObject({ keyId: '{{secret:RAZORPAY_KEY_ID}}' });
    const code = (auth: unknown) => {
      try {
        validateConnectionAuth(auth);
        return 'ok';
      } catch (err) {
        return (err as ConnectionAuthError).code;
      }
    };
    expect(code({ ...rzp, keySecret: 'Zx9plainsecretvalue' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...rzp, keySecret: undefined })).toBe('PLAINTEXT_CREDENTIAL');
    // Only a Razorpay key id: a stray value is refused before any call is made.
    expect(code({ ...rzp, keyId: 'ck_0123456789' })).toBe('BAD_AUTH');
    expect(code({ ...rzp, keyId: 'rzp_live_x:y' })).toBe('BAD_AUTH');
    expect(code({ ...rzp, merchantId: 'x' })).toBe('BAD_AUTH');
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

describe('Zoho OAuth', () => {
  const ZOHO: ZohoOAuth = { type: 'zoho_oauth', organizationId: '60012345', clientId: '1000.CLIENT', clientSecret: '{{secret:ZOHO_SECRET}}', refreshToken: '{{secret:ZOHO_REFRESH}}' };
  const zohoPolicy: EgressPolicy = { ...policy, allowedHosts: ['accounts.zoho.in'] };
  function zohoSetup(responses: Response[], now = { t: 1_000_000 }) {
    const fetch = jest.fn(async (_url: unknown, _init?: unknown) => responses.shift() ?? json(500, {}));
    const reveal = jest.fn(async (name: string) => (name === 'ZOHO_SECRET' ? 'zs3cr3t' : '1000.refresh.r3fr3sh'));
    const cache = new OAuthTokenCache(() => now.t);
    const used: string[] = [];
    const req = { cacheKey: 'co:zoho:1', auth: ZOHO, accountsUrl: 'https://accounts.zoho.in', reveal, policy: zohoPolicy, deps: { resolve, fetch: fetch as never }, used };
    return { fetch, reveal, used, cache, now, req, get: () => zohoAccessToken(cache, req) };
  }
  const sent = (fetch: jest.Mock, n = 0) => {
    const [url, init] = fetch.mock.calls[n] as unknown as [URL, { method: string; body: string }];
    return { url: String(url), method: init.method, form: Object.fromEntries(new URLSearchParams(init.body)) };
  };
  const code = (auth: unknown) => {
    try {
      validateConnectionAuth(auth);
      return 'ok';
    } catch (err) {
      return (err as ConnectionAuthError).code;
    }
  };

  it('takes the organization id, a client id, and the secret and refresh token as vault references only', () => {
    expect(validateConnectionAuth({ ...ZOHO, organizationId: 60012345 })).toEqual(ZOHO);
    expect(code({ ...ZOHO, refreshToken: '1000.plain.token' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...ZOHO, clientSecret: 'zs3cr3t' })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...ZOHO, organizationId: 'acme' })).toBe('BAD_AUTH');
    expect(code({ ...ZOHO, scope: 'ZohoBooks.invoices.ALL' })).toBe('BAD_AUTH');
  });

  it("refreshes at the organization's Accounts server with everything in the form body, then reuses the token for its hour", async () => {
    const t = zohoSetup([json(200, { access_token: '1000.access.one', api_domain: 'https://www.zohoapis.in', token_type: 'Bearer', expires_in: 3600 }), json(200, { access_token: '1000.access.two', token_type: 'Bearer', expires_in: 3600 })]);
    expect(await t.get()).toBe('1000.access.one');
    // Never in the URL: Zoho's own SDKs send these in the body.
    expect(sent(t.fetch)).toEqual({ url: 'https://accounts.zoho.in/oauth/v2/token', method: 'POST', form: { grant_type: 'refresh_token', client_id: '1000.CLIENT', client_secret: 'zs3cr3t', refresh_token: '1000.refresh.r3fr3sh' } });
    expect(t.used).toEqual(expect.arrayContaining(['zs3cr3t', '1000.refresh.r3fr3sh', '1000.access.one']));
    t.now.t += 58 * 60 * 1000;
    expect(await t.get()).toBe('1000.access.one');
    t.now.t += 60 * 1000;
    expect(await t.get()).toBe('1000.access.two');
    expect(t.fetch).toHaveBeenCalledTimes(2);
  });

  it("reads Zoho's refusals, which come with HTTP 200, and retries only its throttle", async () => {
    const refused = zohoSetup([json(200, { error: 'invalid_client' })]);
    await expect(refused.get()).rejects.toMatchObject({ message: 'token endpoint refused the request (invalid_client)', retryable: false });
    const throttled = zohoSetup([json(200, { error: 'Access Denied', error_description: 'You have made too many requests continuously.' })]);
    await expect(throttled.get()).rejects.toMatchObject({ message: 'token endpoint refused the request (Access Denied)', retryable: true });
    const blocked = zohoSetup([]);
    await expect(zohoAccessToken(blocked.cache, { ...blocked.req, policy: { ...zohoPolicy, allowedHosts: ['hooks.example.com'] } })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(blocked.reveal).not.toHaveBeenCalled();
  });

  it('exchanges a grant code for the refresh token, caching the access token that comes with it', async () => {
    const t = zohoSetup([json(200, { access_token: '1000.access.g', refresh_token: '1000.new.refresh', api_domain: 'https://www.zohoapis.in', token_type: 'Bearer', expires_in: 3600 })]);
    await expect(zohoExchangeGrant(t.cache, { ...t.req, code: '1000.grant.code' })).resolves.toEqual({ refreshToken: '1000.new.refresh' });
    expect(sent(t.fetch).form).toEqual({ grant_type: 'authorization_code', client_id: '1000.CLIENT', client_secret: 'zs3cr3t', code: '1000.grant.code' });
    expect(t.used).toEqual(expect.arrayContaining(['1000.grant.code', '1000.new.refresh']));
    expect(await t.get()).toBe('1000.access.g');

    const used = zohoSetup([json(200, { error: 'invalid_code' })]);
    await expect(zohoExchangeGrant(used.cache, { ...used.req, code: '1000.old.code' })).rejects.toMatchObject({ message: 'token endpoint refused the request (invalid_code)' });
    const noRefresh = zohoSetup([json(200, { access_token: '1000.access.x', token_type: 'Bearer', expires_in: 3600 })]);
    await expect(zohoExchangeGrant(noRefresh.cache, { ...noRefresh.req, code: '1000.a.b' })).rejects.toThrow(/no refresh token/);
  });
});

describe('Google service account', () => {
  const EMAIL = 'ims-sync@acme-books.iam.gserviceaccount.com';
  const GOOGLE: GoogleServiceAccount = { type: 'google_service_account', clientEmail: EMAIL, privateKey: '{{secret:GOOGLE_KEY}}' };
  const googlePolicy: EgressPolicy = { ...policy, allowedHosts: ['oauth2.googleapis.com'] };
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const keyFile = (over: Record<string, unknown> = {}) => JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: PEM, ...over });
  const code = (auth: unknown) => {
    try {
      validateConnectionAuth(auth);
      return 'ok';
    } catch (err) {
      return (err as ConnectionAuthError).code;
    }
  };
  function googleSetup(responses: Response[], secret = keyFile(), now = { t: 1_000_000 }) {
    const fetch = jest.fn(async (_url: unknown, _init?: unknown) => responses.shift() ?? json(500, {}));
    const reveal = jest.fn(async () => secret);
    const cache = new OAuthTokenCache(() => now.t);
    const used: string[] = [];
    const req = { cacheKey: 'co:google:1', auth: GOOGLE, reveal, policy: googlePolicy, deps: { resolve, fetch: fetch as never }, used, now: () => 1_800_000_000 };
    return { fetch, reveal, used, cache, now, req, get: () => googleServiceAccountToken(cache, req) };
  }

  it("takes the service account's email plain and its key as a vault reference only", () => {
    expect(validateConnectionAuth({ ...GOOGLE, clientEmail: ` ${EMAIL.toUpperCase()} ` })).toEqual(GOOGLE);
    expect(code({ ...GOOGLE, privateKey: PEM })).toBe('PLAINTEXT_CREDENTIAL');
    expect(code({ ...GOOGLE, clientEmail: 'someone@gmail.com' })).toBe('BAD_AUTH');
    expect(code({ ...GOOGLE, scope: 'drive' })).toBe('BAD_AUTH');
  });

  it('signs an RS256 assertion for the Sheets scope and exchanges it in the form body, then reuses the token for its hour', async () => {
    const t = googleSetup([json(200, { access_token: 'ya29.one', token_type: 'Bearer', expires_in: 3599 }), json(200, { access_token: 'ya29.two', token_type: 'Bearer', expires_in: 3599 })]);
    expect(await t.get()).toBe('ya29.one');
    const [url, init] = t.fetch.mock.calls[0] as unknown as [URL, { method: string; body: string }];
    expect(String(url)).toBe('https://oauth2.googleapis.com/token');
    const form = Object.fromEntries(new URLSearchParams(init.body));
    expect(form.grant_type).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [header, claims, signature] = form.assertion.split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: EMAIL,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
    expect(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, signature, 'base64url')).toBe(true);
    // The key, the assertion and the token are redacted from any diagnostic.
    expect(t.used).toEqual(expect.arrayContaining([PEM.trim(), form.assertion, 'ya29.one']));
    t.now.t += 57 * 60 * 1000;
    expect(await t.get()).toBe('ya29.one');
    t.now.t += 2 * 60 * 1000;
    expect(await t.get()).toBe('ya29.two');
    expect(t.fetch).toHaveBeenCalledTimes(2);
  });

  it('reads the key from a PEM with escaped line breaks, and refuses a key file for another account', () => {
    expect(googlePrivateKey(PEM.replace(/\n/g, '\\n'), EMAIL)).toBe(PEM.trim());
    expect(googlePrivateKey(keyFile(), EMAIL)).toBe(PEM.trim());
    expect(() => googlePrivateKey(keyFile({ client_email: 'other@acme-books.iam.gserviceaccount.com' }), EMAIL)).toThrow('the JSON key file is for other@acme-books.iam.gserviceaccount.com');
    expect(() => googlePrivateKey('not a key', EMAIL)).toThrow('the vault secret holds no PEM private key');
    expect(() => googlePrivateKey('{"type":', EMAIL)).toThrow('not a JSON key file');
  });

  it("reports Google's refusal by its code, and asks for nothing before the egress check passes", async () => {
    const refused = googleSetup([json(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' })]);
    await expect(refused.get()).rejects.toEqual(new OAuthTokenError('token endpoint answered HTTP 400 (invalid_grant)', false));
    const blocked = googleSetup([]);
    await expect(googleServiceAccountToken(blocked.cache, { ...blocked.req, policy: { ...googlePolicy, allowedHosts: ['hooks.example.com'] } })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(blocked.reveal).not.toHaveBeenCalled();
  });
});
