import { createSign } from 'crypto';
import { GOOGLE_SHEETS_SCOPE, GOOGLE_TOKEN_URL } from '../../common/integrations/google-sheets/google-sheets-api';
import { assertAllowedUrl, EgressBlockedError, safePostForm, type EgressPolicy, type SafePostDeps } from '../../common/net/safe-egress';
import { plaintextCredentialFindings, resolveSecretRefs } from '../secret-vault/secret-vault.service';

/**
 * How a connection authenticates beyond its headers (#195). OAuth 2.0 client
 * credentials (RFC 6749 §4.4): the connector gets an access token from the
 * token endpoint with the client's id and secret, and sends it as a Bearer
 * token. The secret is never stored here, only a vault reference to it.
 */
export type OAuthClientCredentials = {
  readonly type: 'oauth2_client_credentials';
  readonly tokenUrl: string;
  /** Plain, or a {{secret:NAME}} reference. */
  readonly clientId: string;
  /** Always a {{secret:NAME}} reference. */
  readonly clientSecret: string;
  readonly scope?: string;
  readonly audience?: string;
};

/**
 * Shopify's client credentials grant, for an app made in the Shopify Dev
 * Dashboard and installed on a store of the same organization. The token
 * endpoint is the store's own /admin/oauth/access_token; the id and secret go
 * in the form body, and the token is sent as X-Shopify-Access-Token.
 */
export type ShopifyClientCredentials = {
  readonly type: 'shopify_client_credentials';
  /** Plain, or a {{secret:NAME}} reference. */
  readonly clientId: string;
  /** Always a {{secret:NAME}} reference. */
  readonly clientSecret: string;
};

/**
 * A WooCommerce REST API key, made in WooCommerce → Settings → Advanced → REST
 * API. Together the consumer key and secret authenticate a request (the key as
 * the user name, the secret as the password), so both live in the vault. Over
 * HTTPS the adapter sends them as HTTP Basic credentials, as WooCommerce's
 * reference says, never in the query string.
 */
export type WooCommerceApiKey = {
  readonly type: 'woocommerce_api_key';
  /** Always a {{secret:NAME}} reference (the ck_… value). */
  readonly consumerKey: string;
  /** Always a {{secret:NAME}} reference (the cs_… value). */
  readonly consumerSecret: string;
};

/**
 * Zoho's OAuth for a Zoho Books organization (#195): a Self Client's id and
 * secret and the refresh token its grant gave, both secrets in the vault. The
 * connector gets an hour's access token from the organization's Zoho Accounts
 * server with the refresh token, and sends it as `Zoho-oauthtoken`. The
 * organization id goes with every call, as Zoho Books requires.
 */
export type ZohoOAuth = {
  readonly type: 'zoho_oauth';
  readonly organizationId: string;
  /** Plain, or a {{secret:NAME}} reference. */
  readonly clientId: string;
  /** Always a {{secret:NAME}} reference. */
  readonly clientSecret: string;
  /** Always a {{secret:NAME}} reference: the vault secret the grant's refresh token is kept in. */
  readonly refreshToken: string;
};

/**
 * A mailbox's sign-in on its own mail server (#195): the user name and the password, the password
 * in the vault. Most providers want an app password here, not the account's own (Gmail and Zoho
 * with two-step verification on, Microsoft 365 with SMTP AUTH enabled for the mailbox).
 */
export type SmtpLogin = {
  readonly type: 'smtp_login';
  /** The mailbox's user name, usually its address. Plain. */
  readonly username: string;
  /** Always a {{secret:NAME}} reference. */
  readonly password: string;
};

/**
 * A Razorpay API key (#195), made in the Razorpay Dashboard → Account & Settings → API Keys. The key id
 * names the account and its mode (rzp_test_… or rzp_live_…) and is shown to browsers by Razorpay's own
 * checkout, so it may be plain; the secret only ever lives in the vault. Sent as HTTP Basic credentials.
 */
export type RazorpayApiKey = {
  readonly type: 'razorpay_api_key';
  /** Plain (rzp_live_…, rzp_test_…), or a {{secret:NAME}} reference. */
  readonly keyId: string;
  /** Always a {{secret:NAME}} reference. */
  readonly keySecret: string;
};

/**
 * A Google Cloud service account (#195), for Google Sheets. Its email names it, and is what a
 * spreadsheet is shared with, so it is plain; its private key only ever lives in the vault, either
 * as the PEM or as the whole JSON key file Google gives. The connector signs a short assertion with
 * the key and exchanges it at Google's token endpoint for an hour's access token (RFC 7523).
 */
export type GoogleServiceAccount = {
  readonly type: 'google_service_account';
  /** name@project.iam.gserviceaccount.com. */
  readonly clientEmail: string;
  /** Always a {{secret:NAME}} reference: the PEM private key, or the JSON key file. */
  readonly privateKey: string;
};

export type ConnectionAuth = OAuthClientCredentials | ShopifyClientCredentials | WooCommerceApiKey | ZohoOAuth | SmtpLogin | RazorpayApiKey | GoogleServiceAccount;

/** A problem with a connection's auth settings, as the API reports it (400). */
export class ConnectionAuthError extends Error {
  constructor(
    readonly code: 'BAD_AUTH' | 'PLAINTEXT_CREDENTIAL',
    message: string,
  ) {
    super(message);
  }
}

/** The token request failed; `retryable` when the endpoint may answer later (network, 5xx, 429). */
export class OAuthTokenError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export const SECRET_REF_ONLY = /^\{\{secret:[A-Za-z][A-Za-z0-9._-]{0,63}\}\}$/;
const KEYS = new Set(['type', 'tokenUrl', 'clientId', 'clientSecret', 'scope', 'audience']);
const SHOPIFY_KEYS = new Set(['type', 'clientId', 'clientSecret']);
const WOOCOMMERCE_KEYS = new Set(['type', 'consumerKey', 'consumerSecret']);
const ZOHO_KEYS = new Set(['type', 'organizationId', 'clientId', 'clientSecret', 'refreshToken']);
const SMTP_KEYS = new Set(['type', 'username', 'password']);
const RAZORPAY_KEYS = new Set(['type', 'keyId', 'keySecret']);
const GOOGLE_KEYS = new Set(['type', 'clientEmail', 'privateKey']);
/** A service account's email as Google Cloud makes it. */
export const GOOGLE_SERVICE_ACCOUNT_EMAIL = /^[a-z][a-z0-9-]{4,62}@[a-z0-9-]{4,62}\.iam\.gserviceaccount\.com$/;
/** A Razorpay key id as the Dashboard shows it. */
const RAZORPAY_KEY_ID = /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/;
/** Every auth.type a connection may carry, as the refusal of an unknown one lists them. */
const AUTH_TYPES = ['oauth2_client_credentials', 'shopify_client_credentials', 'woocommerce_api_key', 'zoho_oauth', 'smtp_login', 'razorpay_api_key', 'google_service_account'] as const;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

/** The client id and secret both kinds of client credentials take. */
function clientCredentials(auth: Record<string, unknown>): { clientId: string; clientSecret: string } {
  if (!text(auth.clientId, 512)) throw new ConnectionAuthError('BAD_AUTH', 'auth.clientId is required');
  if (typeof auth.clientSecret !== 'string' || !SECRET_REF_ONLY.test(auth.clientSecret.trim())) {
    throw new ConnectionAuthError('PLAINTEXT_CREDENTIAL', 'auth.clientSecret must be a vault reference, {{secret:NAME}}');
  }
  return { clientId: (auth.clientId as string).trim(), clientSecret: auth.clientSecret.trim() };
}

/** Checks auth settings as saved on a connection; `null` (or undefined) means none. */
export function validateConnectionAuth(auth: unknown): ConnectionAuth | null {
  if (auth === null || auth === undefined) return null;
  if (!isObject(auth)) throw new ConnectionAuthError('BAD_AUTH', 'auth must be an object');
  if (auth.type === 'google_service_account') {
    const unknownKeys = Object.keys(auth).filter((k) => !GOOGLE_KEYS.has(k));
    if (unknownKeys.length) throw new ConnectionAuthError('BAD_AUTH', `auth has no setting ${unknownKeys.join(', ')}`);
    const clientEmail = typeof auth.clientEmail === 'string' ? auth.clientEmail.trim().toLowerCase() : '';
    if (!GOOGLE_SERVICE_ACCOUNT_EMAIL.test(clientEmail)) {
      throw new ConnectionAuthError('BAD_AUTH', "auth.clientEmail is the service account's email, name@project.iam.gserviceaccount.com");
    }
    if (typeof auth.privateKey !== 'string' || !SECRET_REF_ONLY.test(auth.privateKey.trim())) {
      throw new ConnectionAuthError('PLAINTEXT_CREDENTIAL', 'auth.privateKey must be a vault reference, {{secret:NAME}}, to the private key or the JSON key file');
    }
    return { type: 'google_service_account', clientEmail, privateKey: auth.privateKey.trim() };
  }
  if (auth.type === 'razorpay_api_key') {
    const unknownKeys = Object.keys(auth).filter((k) => !RAZORPAY_KEYS.has(k));
    if (unknownKeys.length) throw new ConnectionAuthError('BAD_AUTH', `auth has no setting ${unknownKeys.join(', ')}`);
    const keyId = typeof auth.keyId === 'string' ? auth.keyId.trim() : '';
    if (!RAZORPAY_KEY_ID.test(keyId) && !SECRET_REF_ONLY.test(keyId)) {
      throw new ConnectionAuthError('BAD_AUTH', 'auth.keyId is the Razorpay key id (rzp_live_… or rzp_test_…), or a vault reference to it');
    }
    if (typeof auth.keySecret !== 'string' || !SECRET_REF_ONLY.test(auth.keySecret.trim())) {
      throw new ConnectionAuthError('PLAINTEXT_CREDENTIAL', 'auth.keySecret must be a vault reference, {{secret:NAME}}');
    }
    return { type: 'razorpay_api_key', keyId, keySecret: auth.keySecret.trim() };
  }
  if (auth.type === 'smtp_login') {
    const unknownKeys = Object.keys(auth).filter((k) => !SMTP_KEYS.has(k));
    if (unknownKeys.length) throw new ConnectionAuthError('BAD_AUTH', `auth has no setting ${unknownKeys.join(', ')}`);
    if (!text(auth.username, 320) || /[\r\n\0]/.test(auth.username as string)) throw new ConnectionAuthError('BAD_AUTH', "auth.username is the mailbox's user name, usually its address");
    if (typeof auth.password !== 'string' || !SECRET_REF_ONLY.test(auth.password.trim())) {
      throw new ConnectionAuthError('PLAINTEXT_CREDENTIAL', 'auth.password must be a vault reference, {{secret:NAME}}');
    }
    return { type: 'smtp_login', username: (auth.username as string).trim(), password: auth.password.trim() };
  }
  if (auth.type === 'zoho_oauth') {
    const unknownKeys = Object.keys(auth).filter((k) => !ZOHO_KEYS.has(k));
    if (unknownKeys.length) throw new ConnectionAuthError('BAD_AUTH', `auth has no setting ${unknownKeys.join(', ')}`);
    const organizationId = typeof auth.organizationId === 'string' || typeof auth.organizationId === 'number' ? String(auth.organizationId).trim() : '';
    if (!/^\d{1,32}$/.test(organizationId)) throw new ConnectionAuthError('BAD_AUTH', 'auth.organizationId is the Zoho Books organization ID, digits only');
    if (typeof auth.refreshToken !== 'string' || !SECRET_REF_ONLY.test(auth.refreshToken.trim())) {
      throw new ConnectionAuthError('PLAINTEXT_CREDENTIAL', 'auth.refreshToken must be a vault reference, {{secret:NAME}}');
    }
    return { type: 'zoho_oauth', organizationId, ...clientCredentials(auth), refreshToken: auth.refreshToken.trim() };
  }
  if (auth.type === 'woocommerce_api_key') {
    const unknownKeys = Object.keys(auth).filter((k) => !WOOCOMMERCE_KEYS.has(k));
    if (unknownKeys.length) throw new ConnectionAuthError('BAD_AUTH', `auth has no setting ${unknownKeys.join(', ')}`);
    for (const key of ['consumerKey', 'consumerSecret'] as const) {
      if (typeof auth[key] !== 'string' || !SECRET_REF_ONLY.test((auth[key] as string).trim())) {
        throw new ConnectionAuthError('PLAINTEXT_CREDENTIAL', `auth.${key} must be a vault reference, {{secret:NAME}}`);
      }
    }
    return { type: 'woocommerce_api_key', consumerKey: (auth.consumerKey as string).trim(), consumerSecret: (auth.consumerSecret as string).trim() };
  }
  if (auth.type === 'shopify_client_credentials') {
    const unknownKeys = Object.keys(auth).filter((k) => !SHOPIFY_KEYS.has(k));
    if (unknownKeys.length) throw new ConnectionAuthError('BAD_AUTH', `auth has no setting ${unknownKeys.join(', ')}`);
    return { type: 'shopify_client_credentials', ...clientCredentials(auth) };
  }
  const unknown = Object.keys(auth).filter((k) => !KEYS.has(k));
  if (unknown.length) throw new ConnectionAuthError('BAD_AUTH', `auth has no setting ${unknown.join(', ')}`);
  if (auth.type !== 'oauth2_client_credentials') {
    throw new ConnectionAuthError('BAD_AUTH', `auth.type must be ${AUTH_TYPES.slice(0, -1).map((t) => `"${t}"`).join(', ')} or "${AUTH_TYPES.at(-1)}"`);
  }
  if (!text(auth.tokenUrl, 2000)) throw new ConnectionAuthError('BAD_AUTH', 'auth.tokenUrl is required');
  let url: URL;
  try {
    url = new URL(auth.tokenUrl as string);
  } catch {
    throw new ConnectionAuthError('BAD_AUTH', 'auth.tokenUrl must be a valid URL');
  }
  if (url.protocol !== 'https:') throw new ConnectionAuthError('BAD_AUTH', 'auth.tokenUrl must use https');
  const inUrl = plaintextCredentialFindings({ url: auth.tokenUrl as string });
  if (inUrl.length) throw new ConnectionAuthError('PLAINTEXT_CREDENTIAL', `auth.tokenUrl carries ${inUrl.join(', ')}`);
  const credentials = clientCredentials(auth);
  for (const key of ['scope', 'audience'] as const) {
    if (auth[key] !== undefined && !text(auth[key], 1000)) throw new ConnectionAuthError('BAD_AUTH', `auth.${key} must be a non-empty string`);
  }
  return {
    type: 'oauth2_client_credentials',
    tokenUrl: auth.tokenUrl as string,
    ...credentials,
    ...(auth.scope !== undefined ? { scope: auth.scope as string } : {}),
    ...(auth.audience !== undefined ? { audience: auth.audience as string } : {}),
  };
}

/** Seconds before expiry at which a cached token is no longer used. */
const EXPIRY_MARGIN_SECONDS = 60;
/** Lifetime assumed when the endpoint does not say (expires_in is RECOMMENDED, not required). */
const DEFAULT_LIFETIME_SECONDS = 3600;

/**
 * Access tokens by connection, in this process only: a token is a credential,
 * so it is never written to Redis or the database. Keyed by the connection and
 * its auth settings, so changing those drops its token.
 */
export class OAuthTokenCache {
  private readonly tokens = new Map<string, { token: string; expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  get(key: string): string | undefined {
    const hit = this.tokens.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt - EXPIRY_MARGIN_SECONDS * 1000 <= this.now()) {
      this.tokens.delete(key);
      return undefined;
    }
    return hit.token;
  }

  set(key: string, token: string, lifetimeSeconds: number): void {
    this.tokens.set(key, { token, expiresAt: this.now() + lifetimeSeconds * 1000 });
  }

  delete(key: string): void {
    this.tokens.delete(key);
  }
}

export type TokenRequest = {
  readonly cacheKey: string;
  readonly auth: OAuthClientCredentials;
  /** Reveals a vault secret by name; audited by the vault. */
  readonly reveal: (name: string) => Promise<string>;
  readonly policy: EgressPolicy;
  readonly deps?: SafePostDeps;
  /** Every secret value used, so diagnostics can be redacted. */
  readonly used?: string[];
};

const form = (v: string) => encodeURIComponent(v).replace(/%20/g, '+');

/**
 * A Bearer token for the connection: the cached one, or a new one from the
 * token endpoint. The endpoint must pass the egress check before any secret is
 * revealed. The client authenticates with HTTP Basic (RFC 6749 §2.3.1).
 */
export async function bearerToken(cache: OAuthTokenCache, req: TokenRequest): Promise<string> {
  const cached = cache.get(req.cacheKey);
  if (cached) return cached;
  assertAllowedUrl(req.auth.tokenUrl, req.policy);
  const reveal = revealer(req);
  const clientId = await resolveSecretRefs(req.auth.clientId, reveal);
  const clientSecret = await resolveSecretRefs(req.auth.clientSecret, reveal);
  const basic = Buffer.from(`${form(clientId)}:${form(clientSecret)}`).toString('base64');
  req.used?.push(basic);
  const fields = { grant_type: 'client_credentials', ...(req.auth.scope ? { scope: req.auth.scope } : {}), ...(req.auth.audience ? { audience: req.auth.audience } : {}) };
  return requestToken(cache, req, req.auth.tokenUrl, fields, { Authorization: `Basic ${basic}` }, true);
}

/** The Shopify token endpoint of a store: https://{store}.myshopify.com/admin/oauth/access_token. */
export const shopifyTokenUrl = (storeUrl: string) => new URL('/admin/oauth/access_token', storeUrl).toString();

export type ShopifyTokenRequest = Omit<TokenRequest, 'auth'> & {
  readonly auth: ShopifyClientCredentials;
  /** The store, https://{store}.myshopify.com. */
  readonly storeUrl: string;
};

/**
 * A Shopify access token from the store's client credentials grant, cached
 * until a minute before it expires (Shopify's last 24 hours). As Shopify's
 * reference shows, the client id and secret go in the form body and no scope
 * is sent: the token carries the scopes the store granted the app. The answer
 * has no token_type, so none is required.
 */
export async function shopifyAccessToken(cache: OAuthTokenCache, req: ShopifyTokenRequest): Promise<string> {
  const cached = cache.get(req.cacheKey);
  if (cached) return cached;
  const tokenUrl = shopifyTokenUrl(req.storeUrl);
  assertAllowedUrl(tokenUrl, req.policy);
  const reveal = revealer(req);
  const clientId = await resolveSecretRefs(req.auth.clientId, reveal);
  const clientSecret = await resolveSecretRefs(req.auth.clientSecret, reveal);
  return requestToken(cache, req, tokenUrl, { grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }, {}, false);
}

export type ZohoTokenRequest = Omit<TokenRequest, 'auth'> & {
  readonly auth: ZohoOAuth;
  /** The organization's Zoho Accounts server, https://accounts.zoho.{dc}. */
  readonly accountsUrl: string;
};

/**
 * A Zoho access token from the refresh token, cached until a minute before it expires (Zoho's last an
 * hour). Zoho lets a refresh token make 10 access tokens in 10 minutes and keep 15 alive, so tokens
 * are reused, never fetched per call. As Zoho's own SDKs send them, the client id and secret and the
 * refresh token go in the form body, never the URL.
 */
export async function zohoAccessToken(cache: OAuthTokenCache, req: ZohoTokenRequest): Promise<string> {
  const cached = cache.get(req.cacheKey);
  if (cached) return cached;
  const tokenUrl = `${req.accountsUrl}/oauth/v2/token`;
  assertAllowedUrl(tokenUrl, req.policy);
  const reveal = revealer(req);
  const clientId = await resolveSecretRefs(req.auth.clientId, reveal);
  const clientSecret = await resolveSecretRefs(req.auth.clientSecret, reveal);
  const refreshToken = await resolveSecretRefs(req.auth.refreshToken, reveal);
  return requestToken(cache, req, tokenUrl, { grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken }, {}, true);
}

/**
 * Exchanges a Self Client's grant code (Zoho API console → Self Client → Generate Code; it lasts
 * minutes and works once) for the organization's refresh token, which the caller keeps in the vault.
 * The access token that comes with it is cached as a refreshed one would be.
 */
export async function zohoExchangeGrant(cache: OAuthTokenCache, req: ZohoTokenRequest & { readonly code: string }): Promise<{ refreshToken: string }> {
  const tokenUrl = `${req.accountsUrl}/oauth/v2/token`;
  assertAllowedUrl(tokenUrl, req.policy);
  const reveal = revealer(req);
  const clientId = await resolveSecretRefs(req.auth.clientId, reveal);
  const clientSecret = await resolveSecretRefs(req.auth.clientSecret, reveal);
  req.used?.push(req.code);
  let refreshToken: string | undefined;
  await requestToken(cache, req, tokenUrl, { grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code: req.code }, {}, true, (answer) => {
    refreshToken = typeof answer.refresh_token === 'string' && answer.refresh_token ? answer.refresh_token : undefined;
  });
  if (!refreshToken) throw new OAuthTokenError('Zoho gave no refresh token: generate the code again, for the Self Client', false);
  req.used?.push(refreshToken);
  return { refreshToken };
}

export type GoogleTokenRequest = Omit<TokenRequest, 'auth'> & {
  readonly auth: GoogleServiceAccount;
  /** Seconds since the epoch, for tests. */
  readonly now?: () => number;
};

/** An assertion is good for this long; Google accepts at most an hour. */
const GOOGLE_ASSERTION_SECONDS = 3600;

/**
 * The PEM private key a vault secret holds: the key itself (with real or escaped line breaks), or
 * the JSON key file Google gives, whose client_email must then be the connection's.
 */
export function googlePrivateKey(secret: string, clientEmail: string): string {
  const text = secret.trim();
  let pem = text;
  if (text.startsWith('{')) {
    let file: { private_key?: unknown; client_email?: unknown; type?: unknown };
    try {
      file = JSON.parse(text) as typeof file;
    } catch {
      throw new OAuthTokenError('the vault secret is not a JSON key file nor a PEM private key', false);
    }
    if (typeof file.private_key !== 'string') throw new OAuthTokenError('the JSON key file has no private_key', false);
    if (typeof file.client_email === 'string' && file.client_email.trim().toLowerCase() !== clientEmail) {
      throw new OAuthTokenError(`the JSON key file is for ${file.client_email}, not ${clientEmail}`, false);
    }
    pem = file.private_key;
  }
  if (!pem.includes('\n') && pem.includes('\\n')) pem = pem.replace(/\\n/g, '\n');
  if (!/^-----BEGIN (RSA )?PRIVATE KEY-----/.test(pem.trim())) throw new OAuthTokenError('the vault secret holds no PEM private key', false);
  return pem.trim();
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString('base64url');

/**
 * A Google access token for the Sheets scope from a service account's key (RFC 7523 JWT bearer
 * grant), cached until a minute before it expires (Google's last an hour). The assertion is signed
 * here with RS256 and sent in the form body; the key never leaves the process.
 */
export async function googleServiceAccountToken(cache: OAuthTokenCache, req: GoogleTokenRequest): Promise<string> {
  const cached = cache.get(req.cacheKey);
  if (cached) return cached;
  assertAllowedUrl(GOOGLE_TOKEN_URL, req.policy);
  const reveal = revealer(req);
  const pem = googlePrivateKey(await resolveSecretRefs(req.auth.privateKey, reveal), req.auth.clientEmail);
  const iat = Math.floor((req.now ?? (() => Date.now() / 1000))());
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({ iss: req.auth.clientEmail, scope: GOOGLE_SHEETS_SCOPE, aud: GOOGLE_TOKEN_URL, iat, exp: iat + GOOGLE_ASSERTION_SECONDS }));
  let signature: string;
  try {
    signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(pem, 'base64url');
  } catch {
    throw new OAuthTokenError('the private key cannot sign: check that the vault secret is the service account\'s key', false);
  }
  const assertion = `${header}.${claims}.${signature}`;
  req.used?.push(assertion, pem);
  return requestToken(cache, req, GOOGLE_TOKEN_URL, { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }, {}, true);
}

/** Reveals a vault secret and remembers its value, so diagnostics can be redacted. */
const revealer = (req: Pick<TokenRequest, 'reveal' | 'used'>) => async (name: string) => {
  const value = await req.reveal(name);
  req.used?.push(value);
  return value;
};

/**
 * An OAuth error code from a token endpoint's answer (RFC 6749 §5.2), when it is one. Zoho also
 * answers a refused request with HTTP 200 and an error, some in words ("Access Denied").
 */
function errorCode(body: string): string | null {
  try {
    const code = (JSON.parse(body) as { error?: unknown }).error;
    return typeof code === 'string' && /^[A-Za-z_][A-Za-z_ ]{0,63}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

/** Asks the token endpoint, reads its answer and caches the token. */
async function requestToken(
  cache: OAuthTokenCache,
  req: Pick<TokenRequest, 'cacheKey' | 'policy' | 'deps' | 'used'>,
  tokenUrl: string,
  fields: Record<string, string>,
  headers: Record<string, string>,
  requireBearer: boolean,
  /** Sees the whole answer, for what else it carries (a refresh token). */
  onAnswer?: (answer: Record<string, unknown>) => void,
): Promise<string> {
  let res: { status: number; body: string };
  try {
    res = await safePostForm(tokenUrl, fields, headers, req.policy, req.deps);
  } catch (err) {
    // A request the guard refused (a redirect, an oversized answer) will be refused again.
    throw new OAuthTokenError(`token request failed: ${(err as Error).message}`, !(err instanceof EgressBlockedError));
  }
  if (res.status < 200 || res.status >= 300) {
    // The OAuth error code says why (invalid_client, shop_not_permitted); the description is not echoed.
    const code = errorCode(res.body);
    throw new OAuthTokenError(`token endpoint answered HTTP ${res.status}${code ? ` (${code})` : ''}`, res.status >= 500 || res.status === 429);
  }
  let parsed: { access_token?: unknown; token_type?: unknown; expires_in?: unknown };
  try {
    parsed = JSON.parse(res.body) as typeof parsed;
  } catch {
    throw new OAuthTokenError('token endpoint did not answer JSON', false);
  }
  if (typeof parsed.access_token !== 'string' || !parsed.access_token) {
    // Zoho refuses with HTTP 200 and an error. "Access Denied" is its throttle: 10 tokens in 10 minutes.
    const code = errorCode(res.body);
    if (code) throw new OAuthTokenError(`token endpoint refused the request (${code})`, /access denied/i.test(code));
    throw new OAuthTokenError('token endpoint gave no access_token', false);
  }
  onAnswer?.(parsed as Record<string, unknown>);
  if (requireBearer && (typeof parsed.token_type !== 'string' || parsed.token_type.toLowerCase() !== 'bearer')) {
    throw new OAuthTokenError(`token endpoint gave a ${String(parsed.token_type ?? 'missing')} token, not a Bearer token`, false);
  }
  req.used?.push(parsed.access_token);
  const lifetime = typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : DEFAULT_LIFETIME_SECONDS;
  // A token that would expire within the margin is used for this request only.
  if (lifetime > EXPIRY_MARGIN_SECONDS) cache.set(req.cacheKey, parsed.access_token, lifetime);
  return parsed.access_token;
}
