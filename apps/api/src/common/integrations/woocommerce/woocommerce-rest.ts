import { assertAllowedUrl, EgressBlockedError, safeJsonRequest, type EgressPolicy, type SafePostDeps } from '@/common/net/safe-egress';

/**
 * WooCommerce's REST API, v3 (#195): the current version, for WooCommerce 3.5+
 * on WordPress 4.4+ with pretty permalinks (the API is not served under plain
 * ones). Every call the adapter makes is written against v3, so the version
 * belongs to the code, not to a connection.
 */
export const WOO_API_PATH = '/wp-json/wc/v3';

/** A REST call may run longer than a webhook (a store under load); still bounded. */
export const WOO_TIMEOUT_MS = 15_000;

/** The most a WordPress REST collection returns per page. */
export const WOO_MAX_PER_PAGE = 100;

/** A REST API key, as made in WooCommerce → Settings → Advanced → REST API. */
export type WooCredentials = { readonly key: string; readonly secret: string };

/** How the adapter reaches one store. */
export type WooAccess = {
  /** The site's address, https://… (WordPress may live under a path); no trailing slash. */
  readonly storeUrl: string;
  /** The consumer key and secret, from the vault. */
  credentials(purpose: string): Promise<WooCredentials>;
};

/** A call that did not succeed; `retryable` when the same call may succeed later. */
export class WooError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    /** The HTTP status the store answered with, when it answered. */
    readonly status?: number,
    /** WooCommerce's or WordPress's error code (woocommerce_rest_…, rest_…), when the answer had one. */
    readonly code?: string,
  ) {
    super(message);
    this.name = 'WooError';
  }
}

export type WooCall = {
  readonly policy: EgressPolicy;
  readonly deps?: SafePostDeps;
  /** Why the key is used, for the vault's audit trail. */
  readonly purpose: string;
};

/** Query parameters; a list is sent comma-separated, as WordPress reads list parameters. */
export type WooQuery = Readonly<Record<string, string | number | boolean | readonly (string | number)[] | undefined>>;

/** The answer: its JSON, and the totals WordPress reports for a list (X-WP-Total, X-WP-TotalPages). */
export type WooResponse<T> = { readonly data: T; readonly status: number; readonly total: number | null; readonly totalPages: number | null };

/** A v3 endpoint of the store, e.g. wooApiUrl('https://shop.example.com', '/products', { sku: 'A1' }). */
export function wooApiUrl(storeUrl: string, path: string, query: WooQuery = {}): string {
  const url = new URL(`${storeUrl.replace(/\/+$/, '')}${WOO_API_PATH}${path}`);
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue;
    url.searchParams.set(name, Array.isArray(value) ? value.join(',') : String(value));
  }
  return url.toString();
}

const header = (headers: Headers, name: string) => {
  const n = Number(headers.get(name));
  return headers.has(name) && Number.isInteger(n) && n >= 0 ? n : null;
};
const oneLine = (text: string) =>
  text
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);

/**
 * One call to the store's v3 API. The endpoint must pass the egress check
 * before the key is revealed, and the key goes as HTTP Basic credentials, as
 * WooCommerce's reference says for HTTPS, never in the query string. Only GET
 * and POST are sent: WooCommerce's routes take POST for an update as well as
 * PUT, and some servers (ModSecurity) refuse PUT. No redirect is followed,
 * since the request carries the key.
 *
 * Failures are WooError. WordPress answers an error as { code, message,
 * data: { status } }; one worth sending again later is a timeout or other
 * network trouble, throttling (429) or the store's own failure (500, 502, 503,
 * 504). Anything else (a refused key, a missing resource, a rejected value)
 * needs a person.
 */
export async function wooRequest<T>(
  access: WooAccess,
  method: 'GET' | 'POST',
  path: string,
  options: { readonly query?: WooQuery; readonly body?: unknown },
  call: WooCall,
): Promise<WooResponse<T>> {
  const url = wooApiUrl(access.storeUrl, path, options.query);
  const policy = { ...call.policy, timeoutMs: Math.max(call.policy.timeoutMs, WOO_TIMEOUT_MS) };
  // Before any secret: a request the guard would refuse never reveals the key.
  assertAllowedUrl(url, policy);

  let credentials: WooCredentials;
  try {
    credentials = await access.credentials(call.purpose);
  } catch (err) {
    throw new WooError(`API key: ${(err as Error).message}`, false);
  }
  if (/[:\r\n]/.test(credentials.key)) throw new WooError('API key: the consumer key cannot hold ":" or a line break', false);
  const authorization = `Basic ${Buffer.from(`${credentials.key}:${credentials.secret}`).toString('base64')}`;

  let res: { status: number; body: string; headers: Headers };
  try {
    res = await safeJsonRequest(method, url, method === 'POST' ? (options.body ?? {}) : undefined, { Authorization: authorization }, policy, call.deps);
  } catch (err) {
    if (err instanceof EgressBlockedError) {
      if (/^Redirect \(HTTP/.test(err.message)) {
        throw new WooError(`${err.message}; give the store's address as WordPress serves it (https, with or without www)`, false);
      }
      throw err;
    }
    // Network trouble: a timeout, a reset, a DNS failure.
    throw new WooError((err as Error).message, true);
  }

  let parsed: unknown;
  let json = true;
  try {
    parsed = res.body === '' ? null : JSON.parse(res.body);
  } catch {
    json = false;
  }
  if (res.status < 200 || res.status >= 300) throw httpFailure(res.status, json ? parsed : null);
  if (!json) throw new WooError(`the store did not answer JSON (HTTP ${res.status}): check the store URL; WooCommerce's REST API needs pretty permalinks`, false, res.status);
  return { data: parsed as T, status: res.status, total: header(res.headers, 'x-wp-total'), totalPages: header(res.headers, 'x-wp-totalpages') };
}

/** Statuses worth sending again: throttling, a timeout at a gateway, the store's own failure. */
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

/** What an answer other than 2xx means, with WordPress's own code and message when it gave them. */
function httpFailure(status: number, body: unknown): WooError {
  const error = body && typeof body === 'object' && !Array.isArray(body) ? (body as { code?: unknown; message?: unknown }) : {};
  const code = typeof error.code === 'string' && error.code ? error.code : undefined;
  const message = typeof error.message === 'string' && error.message.trim() ? oneLine(error.message) : undefined;
  const meaning: Record<number, string> = {
    401: 'the store refused the API key (HTTP 401)',
    403: "forbidden (HTTP 403): the key's user may lack the permission, or a firewall blocks the API",
    404: "not found (HTTP 404): check the store URL; WooCommerce's REST API needs pretty permalinks",
    429: 'throttled (HTTP 429)',
    501: 'the server refused the request method (HTTP 501)',
  };
  const said = code || message ? `${code ?? `HTTP ${status}`}${message ? `: ${message}` : ''}` : (meaning[status] ?? (status >= 500 ? `the store failed (HTTP ${status})` : `HTTP ${status}`));
  return new WooError(said, RETRYABLE_STATUSES.has(status), status, code);
}

/** What a connection test reports: the store's catalogue and order counts, and its currency. */
export type WooStoreSummary = { readonly products: number | null; readonly orders: number | null; readonly currency: string | null };

/**
 * Reads what a connection test shows, with the calls the syncs need to work:
 * products and orders (their totals, one record each), then the store's
 * currency. A key whose user may not read the store's settings still passes,
 * without a currency.
 */
export async function wooStoreSummary(access: WooAccess, call: WooCall): Promise<WooStoreSummary> {
  const products = await wooRequest<unknown[]>(access, 'GET', '/products', { query: { per_page: 1 } }, call);
  const orders = await wooRequest<unknown[]>(access, 'GET', '/orders', { query: { per_page: 1 } }, call);
  let currency: string | null = null;
  try {
    const { data } = await wooRequest<{ code?: unknown }>(access, 'GET', '/data/currencies/current', {}, call);
    currency = typeof data?.code === 'string' && /^[A-Z]{3}$/.test(data.code) ? data.code : null;
  } catch (err) {
    if (!(err instanceof WooError && (err.status === 401 || err.status === 403))) throw err;
  }
  return { products: products.total, orders: orders.total, currency };
}
