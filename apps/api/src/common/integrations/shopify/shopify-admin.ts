import { assertAllowedUrl, EgressBlockedError, safePostJsonForResponse, type EgressPolicy, type SafePostDeps } from '@/common/net/safe-egress';

/**
 * Shopify's GraphQL Admin API (#195). Every query and mutation the adapter
 * sends is written against this version's schema, so the version belongs to
 * the code, not to a connection. Shopify supports a stable version for at
 * least 12 months: move this on with the quarterly release (2026-10 is
 * accessible until 16 October 2027).
 */
export const SHOPIFY_API_VERSION = '2026-10';

/** A store's admin domain, the only base URL a Shopify connection takes. */
export const SHOPIFY_STORE_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com\/?$/;

/** The header Shopify reads the access token from. */
export const SHOPIFY_TOKEN_HEADER = 'X-Shopify-Access-Token';

/** GraphQL calls may run longer than a webhook (a synchronous product write); still bounded. */
export const SHOPIFY_TIMEOUT_MS = 15_000;

/** How the adapter reaches one store. */
export type ShopifyAccess = {
  /** https://{store}.myshopify.com */
  readonly storeUrl: string;
  /** The access token: a vault secret (a custom app's), or one from the client credentials grant. */
  token(purpose: string): Promise<string>;
  /** Forgets a token Shopify refused, so the next call gets a fresh one. Only for the client credentials grant. */
  readonly dropToken?: () => void;
};

/** A call that did not succeed; `retryable` when the same call may succeed later. */
export class ShopifyError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    /** Shopify's error code (THROTTLED, ACCESS_DENIED, …) or the HTTP status, when there is one. */
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ShopifyError';
  }
}

/** The token could not be had; `retryable` as the token endpoint says. Thrown by ShopifyAccess.token. */
export interface ShopifyTokenFailure extends Error {
  readonly retryable?: boolean;
}

export type ShopifyCall = {
  readonly policy: EgressPolicy;
  readonly deps?: SafePostDeps;
  /** Why the token is used, for the vault's audit trail. */
  readonly purpose: string;
};

type GraphqlError = { message?: unknown; extensions?: { code?: unknown } };

/** The store's GraphQL Admin endpoint for the pinned version. */
export const shopifyGraphqlUrl = (storeUrl: string) => `${storeUrl.replace(/\/+$/, '')}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;

/** Shopify's codes for a request worth sending again later. */
const RETRYABLE_CODES = new Set(['THROTTLED', 'INTERNAL_SERVER_ERROR']);

/**
 * Sends one GraphQL document to the store and returns its `data`. The endpoint
 * must pass the egress check before the token is revealed or fetched. Failures
 * are ShopifyError, retryable as Shopify's reference says: throttling (HTTP 429
 * or THROTTLED), Shopify's own errors (5xx, INTERNAL_SERVER_ERROR) and a locked
 * shop (423) may pass later; anything else needs a person. A token Shopify
 * refuses (401) is dropped and fetched again once, when it came from the client
 * credentials grant. Mutations report their own failures in `userErrors`, which
 * the caller reads.
 */
export async function shopifyGraphql<T>(access: ShopifyAccess, query: string, variables: Record<string, unknown>, call: ShopifyCall): Promise<T> {
  const url = shopifyGraphqlUrl(access.storeUrl);
  const policy = { ...call.policy, timeoutMs: Math.max(call.policy.timeoutMs, SHOPIFY_TIMEOUT_MS) };
  // Before any secret: a request the guard would refuse never reveals the token.
  assertAllowedUrl(url, policy);

  const send = async () => {
    let token: string;
    try {
      token = await access.token(call.purpose);
    } catch (err) {
      throw new ShopifyError(`access token: ${(err as Error).message}`, (err as ShopifyTokenFailure).retryable ?? false);
    }
    try {
      return await safePostJsonForResponse(url, { query, variables }, { [SHOPIFY_TOKEN_HEADER]: token }, policy, call.deps);
    } catch (err) {
      if (err instanceof EgressBlockedError) throw err;
      // Network trouble: a timeout, a reset, a DNS failure.
      throw new ShopifyError((err as Error).message, true);
    }
  };

  let res = await send();
  if (res.status === 401 && access.dropToken) {
    access.dropToken();
    res = await send();
  }
  if (res.status !== 200) throw httpFailure(res.status);

  let body: { data?: T; errors?: unknown };
  try {
    body = JSON.parse(res.body) as typeof body;
  } catch {
    throw new ShopifyError('Shopify did not answer JSON', false);
  }
  if (Array.isArray(body.errors) && body.errors.length) {
    const errors = body.errors as GraphqlError[];
    const codes = errors.map((e) => (typeof e.extensions?.code === 'string' ? e.extensions.code : null));
    const code = codes.find((c) => c && RETRYABLE_CODES.has(c)) ?? codes.find(Boolean) ?? undefined;
    const message = typeof errors[0].message === 'string' ? errors[0].message.replace(/\s+/g, ' ').trim().slice(0, 300) : 'GraphQL error';
    throw new ShopifyError(`${code ?? 'GraphQL error'}: ${message}`, codes.some((c) => c !== null && RETRYABLE_CODES.has(c)), code);
  }
  if (body.data === undefined || body.data === null) throw new ShopifyError('Shopify answered without data', false);
  return body.data;
}

/** What a non-200 answer means, per Shopify's status codes. */
function httpFailure(status: number): ShopifyError {
  const meaning: Record<number, string> = {
    400: 'Shopify refused the request (HTTP 400)',
    401: 'Shopify refused the access token (HTTP 401)',
    402: 'the shop is frozen until its bill is paid (HTTP 402)',
    403: 'the shop is forbidden (HTTP 403)',
    404: 'not found: check the store URL (HTTP 404)',
    423: 'the shop is unavailable (HTTP 423)',
    429: 'throttled (HTTP 429)',
  };
  const retryable = status === 429 || status === 423 || status >= 500;
  return new ShopifyError(meaning[status] ?? `HTTP ${status}`, retryable, String(status));
}

/** One mutation's userErrors, as Shopify returns them. */
export type ShopifyUserError = { readonly field?: readonly string[] | null; readonly message: string; readonly code?: string | null };

/** The userErrors of a mutation as one line, or null when there are none. */
export function userErrorsDetail(errors: readonly ShopifyUserError[] | null | undefined): string | null {
  if (!errors?.length) return null;
  return errors
    .slice(0, 3)
    .map((e) => `${e.code ? `${e.code}: ` : ''}${e.message}${e.field?.length ? ` (${e.field.join('.')})` : ''}`)
    .join('; ')
    .slice(0, 400);
}
