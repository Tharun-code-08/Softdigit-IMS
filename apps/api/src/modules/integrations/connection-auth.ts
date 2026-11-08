import { assertAllowedUrl, EgressBlockedError, safePostForm, type EgressPolicy, type SafePostDeps } from '../../common/net/safe-egress';
import { plaintextCredentialFindings, resolveSecretRefs } from '../secret-vault/secret-vault.service';

/**
 * How a connection authenticates beyond its headers (#195). OAuth 2.0 client
 * credentials (RFC 6749 §4.4): the connector gets an access token from the
 * token endpoint with the client's id and secret, and sends it as a Bearer
 * token. The secret is never stored here, only a vault reference to it.
 */
export type ConnectionAuth = {
  readonly type: 'oauth2_client_credentials';
  readonly tokenUrl: string;
  /** Plain, or a {{secret:NAME}} reference. */
  readonly clientId: string;
  /** Always a {{secret:NAME}} reference. */
  readonly clientSecret: string;
  readonly scope?: string;
  readonly audience?: string;
};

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

const SECRET_REF_ONLY = /^\{\{secret:[A-Za-z][A-Za-z0-9._-]{0,63}\}\}$/;
const KEYS = new Set(['type', 'tokenUrl', 'clientId', 'clientSecret', 'scope', 'audience']);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

/** Checks auth settings as saved on a connection; `null` (or undefined) means none. */
export function validateConnectionAuth(auth: unknown): ConnectionAuth | null {
  if (auth === null || auth === undefined) return null;
  if (!isObject(auth)) throw new ConnectionAuthError('BAD_AUTH', 'auth must be an object');
  const unknown = Object.keys(auth).filter((k) => !KEYS.has(k));
  if (unknown.length) throw new ConnectionAuthError('BAD_AUTH', `auth has no setting ${unknown.join(', ')}`);
  if (auth.type !== 'oauth2_client_credentials') throw new ConnectionAuthError('BAD_AUTH', 'auth.type must be "oauth2_client_credentials"');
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
  if (!text(auth.clientId, 512)) throw new ConnectionAuthError('BAD_AUTH', 'auth.clientId is required');
  if (typeof auth.clientSecret !== 'string' || !SECRET_REF_ONLY.test(auth.clientSecret.trim())) {
    throw new ConnectionAuthError('PLAINTEXT_CREDENTIAL', 'auth.clientSecret must be a vault reference, {{secret:NAME}}');
  }
  for (const key of ['scope', 'audience'] as const) {
    if (auth[key] !== undefined && !text(auth[key], 1000)) throw new ConnectionAuthError('BAD_AUTH', `auth.${key} must be a non-empty string`);
  }
  return {
    type: 'oauth2_client_credentials',
    tokenUrl: auth.tokenUrl as string,
    clientId: (auth.clientId as string).trim(),
    clientSecret: (auth.clientSecret as string).trim(),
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
  readonly auth: ConnectionAuth;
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
  const reveal = async (name: string) => {
    const value = await req.reveal(name);
    req.used?.push(value);
    return value;
  };
  const clientId = await resolveSecretRefs(req.auth.clientId, reveal);
  const clientSecret = await resolveSecretRefs(req.auth.clientSecret, reveal);
  const basic = Buffer.from(`${form(clientId)}:${form(clientSecret)}`).toString('base64');
  req.used?.push(basic);
  let res: { status: number; body: string };
  try {
    res = await safePostForm(
      req.auth.tokenUrl,
      { grant_type: 'client_credentials', ...(req.auth.scope ? { scope: req.auth.scope } : {}), ...(req.auth.audience ? { audience: req.auth.audience } : {}) },
      { Authorization: `Basic ${basic}` },
      req.policy,
      req.deps,
    );
  } catch (err) {
    // A request the guard refused (a redirect, an oversized answer) will be refused again.
    throw new OAuthTokenError(`token request failed: ${(err as Error).message}`, !(err instanceof EgressBlockedError));
  }
  if (res.status < 200 || res.status >= 300) {
    throw new OAuthTokenError(`token endpoint answered HTTP ${res.status}`, res.status >= 500 || res.status === 429);
  }
  let parsed: { access_token?: unknown; token_type?: unknown; expires_in?: unknown };
  try {
    parsed = JSON.parse(res.body) as typeof parsed;
  } catch {
    throw new OAuthTokenError('token endpoint did not answer JSON', false);
  }
  if (typeof parsed.access_token !== 'string' || !parsed.access_token) throw new OAuthTokenError('token endpoint gave no access_token', false);
  if (typeof parsed.token_type !== 'string' || parsed.token_type.toLowerCase() !== 'bearer') {
    throw new OAuthTokenError(`token endpoint gave a ${String(parsed.token_type ?? 'missing')} token, not a Bearer token`, false);
  }
  req.used?.push(parsed.access_token);
  const lifetime = typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : DEFAULT_LIFETIME_SECONDS;
  // A token that would expire within the margin is used for this request only.
  if (lifetime > EXPIRY_MARGIN_SECONDS) cache.set(req.cacheKey, parsed.access_token, lifetime);
  return parsed.access_token;
}
