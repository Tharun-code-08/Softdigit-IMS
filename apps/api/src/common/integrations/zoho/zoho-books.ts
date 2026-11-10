import { assertAllowedUrl, EgressBlockedError, safeJsonRequest, type EgressPolicy, type SafePostDeps } from '@/common/net/safe-egress';

/**
 * Zoho Books' REST API, v3 (#195). Zoho Books runs in several data centres,
 * each with its own API domain and its own Zoho Accounts server for OAuth: a
 * connection's base URL is its organization's API root, and the Accounts
 * server follows from it (Zoho's /oauth/serverinfo). China (.com.cn) has no
 * Accounts server listed there, so it is not offered.
 */
export const ZOHO_BOOKS_DOMAINS: Readonly<Record<string, string>> = {
  'www.zohoapis.com': 'https://accounts.zoho.com',
  'www.zohoapis.eu': 'https://accounts.zoho.eu',
  'www.zohoapis.in': 'https://accounts.zoho.in',
  'www.zohoapis.com.au': 'https://accounts.zoho.com.au',
  'www.zohoapis.jp': 'https://accounts.zoho.jp',
  'www.zohoapis.ca': 'https://accounts.zohocloud.ca',
  'www.zohoapis.sa': 'https://accounts.zoho.sa',
  'www.zohoapis.ae': 'https://accounts.zoho.ae',
};

/** The Zoho Books API version the client speaks, in every API root. */
export const ZOHO_BOOKS_API_VERSION = 'v3';

/** An organization's API root, the only base URL a Zoho Books connection takes: https://www.zohoapis.{dc}/books/v3. */
export const ZOHO_BOOKS_URL = /^https:\/\/(www\.zohoapis\.(?:com|eu|in|com\.au|jp|ca|sa|ae))\/books\/v3\/?$/;

/** The Zoho Accounts server of the data centre an API root is in, or null when it is not a Zoho Books root. */
export function zohoAccountsUrl(apiRoot: string): string | null {
  const host = ZOHO_BOOKS_URL.exec(apiRoot)?.[1];
  return host ? (ZOHO_BOOKS_DOMAINS[host] ?? null) : null;
}

/** A call may run longer than a webhook; still bounded. */
export const ZOHO_TIMEOUT_MS = 15_000;

/** How the adapter reaches one organization. */
export type ZohoAccess = {
  /** https://www.zohoapis.{dc}/books/v3, no trailing slash. */
  readonly apiRoot: string;
  /** Sent with every request, as Zoho Books requires. */
  readonly organizationId: string;
  /** An access token from the refresh token (cached for its hour). */
  token(purpose: string): Promise<string>;
  /** Forgets a token Zoho refused, so the next call gets a fresh one. */
  readonly dropToken?: () => void;
};

/** A call that did not succeed; `retryable` when the same call may succeed later. */
export class ZohoError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    /** The HTTP status Zoho answered with, when it answered. */
    readonly status?: number,
    /** Zoho's own error code (1002, 44, …), when the answer had one. */
    readonly code?: number,
  ) {
    super(message);
    this.name = 'ZohoError';
  }
}

/** The token could not be had; `retryable` as the token endpoint says. Thrown by ZohoAccess.token. */
interface ZohoTokenFailure extends Error {
  readonly retryable?: boolean;
}

export type ZohoCall = {
  readonly policy: EgressPolicy;
  readonly deps?: SafePostDeps;
  /** Why the token is used, for the vault's audit trail. */
  readonly purpose: string;
};

export type ZohoQuery = Readonly<Record<string, string | number | boolean | undefined>>;

/** A Zoho Books answer: its JSON (code 0, a message, and the resource), and the status it came with. */
export type ZohoResponse<T> = { readonly data: T & { code: number; message?: string }; readonly status: number };

/** The URL of an API path for the organization: organization_id goes with every request. */
export function zohoUrl(access: Pick<ZohoAccess, 'apiRoot' | 'organizationId'>, path: string, query: ZohoQuery = {}): string {
  const url = new URL(`${access.apiRoot.replace(/\/+$/, '')}${path}`);
  url.searchParams.set('organization_id', access.organizationId);
  for (const [name, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(name, String(value));
  return url.toString();
}

/** Zoho's daily limit for the plan: no call succeeds again until the next day. */
const DAILY_LIMIT_CODE = 45;

/**
 * One call to the organization's API. The endpoint must pass the egress check before a token is
 * revealed or fetched, the token goes as `Authorization: Zoho-oauthtoken …` (as Zoho's reference
 * says, never as a parameter), and no redirect is followed.
 *
 * Failures are ZohoError, retryable as Zoho's reference says: the per-minute and concurrent limits
 * (429 with codes 44 and 1070) and Zoho's own errors (5xx) may pass later, as may network trouble;
 * the plan's daily limit (code 45) does not pass today, and anything else needs a person. A token
 * Zoho refuses (401: one of at most 15 live tokens per refresh token was dropped) is fetched again,
 * once.
 */
export async function zohoRequest<T>(
  access: ZohoAccess,
  method: 'GET' | 'POST',
  path: string,
  options: { readonly query?: ZohoQuery; readonly body?: unknown },
  call: ZohoCall,
): Promise<ZohoResponse<T>> {
  const url = zohoUrl(access, path, options.query);
  const policy = { ...call.policy, timeoutMs: Math.max(call.policy.timeoutMs, ZOHO_TIMEOUT_MS) };
  // Before any secret: a request the guard would refuse never fetches a token.
  assertAllowedUrl(url, policy);

  const send = async () => {
    let token: string;
    try {
      token = await access.token(call.purpose);
    } catch (err) {
      throw new ZohoError(`access token: ${(err as Error).message}`, (err as ZohoTokenFailure).retryable ?? false);
    }
    try {
      return await safeJsonRequest(method, url, method === 'POST' ? (options.body ?? {}) : undefined, { Authorization: `Zoho-oauthtoken ${token}` }, policy, call.deps);
    } catch (err) {
      if (err instanceof EgressBlockedError) throw err;
      // Network trouble: a timeout, a reset, a DNS failure.
      throw new ZohoError((err as Error).message, true);
    }
  };

  let res = await send();
  if (res.status === 401 && access.dropToken) {
    access.dropToken();
    res = await send();
  }
  type Answer = { code?: unknown; message?: unknown };
  let body: Answer | null;
  try {
    const parsed: unknown = JSON.parse(res.body);
    body = parsed && typeof parsed === 'object' ? (parsed as Answer) : null;
  } catch {
    body = null;
  }
  const code = typeof body?.code === 'number' ? body.code : undefined;
  const message = typeof body?.message === 'string' ? body.message.replace(/\s+/g, ' ').trim().slice(0, 300) : undefined;
  if (res.status >= 200 && res.status < 300 && code === 0) return { data: body as unknown as ZohoResponse<T>['data'], status: res.status };
  if (res.status >= 200 && res.status < 300 && !body) throw new ZohoError(`Zoho did not answer JSON (HTTP ${res.status})`, false, res.status);
  const said = code !== undefined || message ? `${code ?? `HTTP ${res.status}`}${message ? `: ${message}` : ''}` : (MEANING[res.status] ?? `HTTP ${res.status}`);
  const retryable = (res.status === 429 && code !== DAILY_LIMIT_CODE) || res.status >= 500;
  throw new ZohoError(code === DAILY_LIMIT_CODE ? `${said} (the plan's daily API limit; it resets tomorrow)` : said, retryable, res.status, code);
}

/** What a status without a Zoho message means, per Zoho's reference. */
const MEANING: Record<number, string> = {
  400: 'Zoho refused the request (HTTP 400)',
  401: 'Zoho refused the access token (HTTP 401)',
  404: 'not found: check the data centre and organization (HTTP 404)',
  405: 'method not allowed (HTTP 405)',
  429: 'rate limit exceeded (HTTP 429)',
  500: "Zoho's own error (HTTP 500)",
};

export type ZohoOrganization = { readonly organizationId: string; readonly name: string; readonly currencyCode: string | null; readonly planName: string | null; readonly active: boolean };

/** The organizations the token's user may reach (GET /organizations, scope ZohoBooks.settings.READ). */
export async function zohoOrganizations(access: ZohoAccess, call: ZohoCall): Promise<ZohoOrganization[]> {
  type Raw = { organization_id?: unknown; name?: unknown; currency_code?: unknown; plan_name?: unknown; is_org_active?: unknown };
  const { data } = await zohoRequest<{ organizations?: Raw[] }>(access, 'GET', '/organizations', {}, call);
  if (!Array.isArray(data.organizations)) throw new ZohoError('Zoho did not answer a list of organizations', false);
  return data.organizations
    .filter((o) => typeof o.organization_id === 'string' || typeof o.organization_id === 'number')
    .map((o) => ({
      organizationId: String(o.organization_id),
      name: typeof o.name === 'string' ? o.name : String(o.organization_id),
      currencyCode: typeof o.currency_code === 'string' ? o.currency_code : null,
      planName: typeof o.plan_name === 'string' ? o.plan_name : null,
      active: o.is_org_active !== false,
    }));
}
