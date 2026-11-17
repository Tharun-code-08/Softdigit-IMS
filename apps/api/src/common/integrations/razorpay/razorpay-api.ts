import { assertAllowedUrl, EgressBlockedError, safeJsonRequest, type EgressPolicy, type SafePostDeps } from '@/common/net/safe-egress';

/**
 * Razorpay's REST API, v1 (#195): the version every call here is written against, so it
 * belongs to the code, not to a connection. One host serves test and live mode; the key
 * decides which.
 */
export const RAZORPAY_API_URL = 'https://api.razorpay.com';
export const RAZORPAY_API_VERSION = 'v1';

/** A call may wait on a payment network behind Razorpay; still bounded. */
export const RAZORPAY_TIMEOUT_MS = 15_000;

/** An API key, as made in the Razorpay Dashboard → Account & Settings → API Keys. */
export type RazorpayCredentials = { readonly keyId: string; readonly keySecret: string };

/** How the adapter reaches one Razorpay account. */
export type RazorpayAccess = {
  /** The key id and secret, from the vault. */
  credentials(purpose: string): Promise<RazorpayCredentials>;
};

/** A call that did not succeed; `retryable` when the same call may succeed later. */
export class RazorpayError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    /** The HTTP status Razorpay answered with, when it answered. */
    readonly status?: number,
    /** Razorpay's error code (BAD_REQUEST_ERROR, GATEWAY_ERROR, SERVER_ERROR), when the answer had one. */
    readonly code?: string,
  ) {
    super(message);
    this.name = 'RazorpayError';
  }
}

export type RazorpayCall = {
  readonly policy: EgressPolicy;
  readonly deps?: SafePostDeps;
  /** Why the key is used, for the vault's audit trail. */
  readonly purpose: string;
};

export type RazorpayQuery = Readonly<Record<string, string | number | undefined>>;

/** A v1 endpoint, e.g. razorpayUrl('/payment_links', { reference_id: 'x' }). */
export function razorpayUrl(path: string, query: RazorpayQuery = {}): string {
  const url = new URL(`${RAZORPAY_API_URL}/${RAZORPAY_API_VERSION}${path}`);
  for (const [name, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(name, String(value));
  return url.toString();
}

/** Which mode a key works in, from its id: rzp_test_… or rzp_live_…. */
export function keyMode(keyId: string): 'test' | 'live' | null {
  if (keyId.startsWith('rzp_test_')) return 'test';
  if (keyId.startsWith('rzp_live_')) return 'live';
  return null;
}

/** Statuses worth sending again: throttling, a timeout at a gateway, Razorpay's own failure. */
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 300);

/**
 * One call to the v1 API. The endpoint must pass the egress check before the key is
 * revealed, and the key goes as HTTP Basic credentials (key id as the user, secret as the
 * password), as Razorpay's reference says. No redirect is followed, since the request
 * carries the key.
 *
 * Failures are RazorpayError. Razorpay answers an error as { error: { code, description,
 * field, reason } }; one worth sending again later is a timeout or other network trouble,
 * throttling (429) or Razorpay's own failure (5xx). Anything else (a refused key, a missing
 * resource, a rejected value) needs a person.
 */
export async function razorpayRequest<T>(
  access: RazorpayAccess,
  method: 'GET' | 'POST',
  path: string,
  options: { readonly query?: RazorpayQuery; readonly body?: unknown },
  call: RazorpayCall,
): Promise<T> {
  const url = razorpayUrl(path, options.query);
  const policy = { ...call.policy, timeoutMs: Math.max(call.policy.timeoutMs, RAZORPAY_TIMEOUT_MS) };
  // Before any secret: a request the guard would refuse never reveals the key.
  assertAllowedUrl(url, policy);

  let credentials: RazorpayCredentials;
  try {
    credentials = await access.credentials(call.purpose);
  } catch (err) {
    throw new RazorpayError(`API key: ${(err as Error).message}`, false);
  }
  if (/[:\r\n]/.test(credentials.keyId)) throw new RazorpayError('API key: the key id cannot hold ":" or a line break', false);
  const authorization = `Basic ${Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64')}`;

  let res: { status: number; body: string };
  try {
    res = await safeJsonRequest(method, url, method === 'POST' ? (options.body ?? {}) : undefined, { Authorization: authorization }, policy, call.deps);
  } catch (err) {
    if (err instanceof EgressBlockedError) throw err;
    // Network trouble: a timeout, a reset, a DNS failure.
    throw new RazorpayError((err as Error).message, true);
  }

  let parsed: unknown;
  try {
    parsed = res.body === '' ? null : JSON.parse(res.body);
  } catch {
    throw new RazorpayError(`Razorpay did not answer JSON (HTTP ${res.status})`, RETRYABLE_STATUSES.has(res.status), res.status);
  }
  if (res.status < 200 || res.status >= 300) throw httpFailure(res.status, parsed);
  return parsed as T;
}

/** What an answer other than 2xx means, with Razorpay's own code and description when it gave them. */
function httpFailure(status: number, body: unknown): RazorpayError {
  const error = body && typeof body === 'object' && 'error' in body ? ((body as { error?: unknown }).error as Record<string, unknown> | null) : null;
  const code = typeof error?.code === 'string' && error.code ? error.code : undefined;
  const description = typeof error?.description === 'string' && error.description.trim() ? oneLine(error.description) : undefined;
  const meaning: Record<number, string> = {
    401: 'Razorpay refused the API key (HTTP 401): check the key id and secret, and that the key is active',
    404: 'not found (HTTP 404)',
    429: 'throttled (HTTP 429)',
  };
  const base = meaning[status] ?? `HTTP ${status}`;
  return new RazorpayError(description && status !== 401 ? `${base}: ${description}` : base, RETRYABLE_STATUSES.has(status), status, code);
}

/** The connection test: one payment read, which any working key may do. Reads nothing else. */
export async function razorpayKeyCheck(access: RazorpayAccess, call: RazorpayCall): Promise<{ readonly mode: 'test' | 'live' | null }> {
  const { keyId } = await access.credentials(call.purpose).catch((err: Error) => {
    throw new RazorpayError(`API key: ${err.message}`, false);
  });
  const data = await razorpayRequest<{ entity?: unknown }>(access, 'GET', '/payments', { query: { count: 1 } }, call);
  if (data?.entity !== 'collection') throw new RazorpayError('Razorpay did not answer with a list of payments', false);
  return { mode: keyMode(keyId) };
}
