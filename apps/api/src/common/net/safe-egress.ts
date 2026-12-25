import { promises as dns, type LookupAddress } from 'dns';
import { BlockList, isIP } from 'net';
import { Agent, fetch as undiciFetch } from 'undici';

/**
 * Secure outbound HTTP for workflow webhooks (E12, #190). A workflow can only
 * reach an allowlisted HTTPS host on port 443, every address the host resolves
 * to must be public, the connection is pinned to an address that was checked
 * (so DNS rebinding cannot swap in a private one), redirects are re-checked,
 * and the request has a timeout and size limits. Nothing here reads secrets:
 * header values come from the workflow configuration as given.
 */

export class EgressBlockedError extends Error {
  readonly code = 'EGRESS_BLOCKED';
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'EgressBlockedError';
  }
}

export type EgressPolicy = {
  /** Exact host names, or `*.example.com` for any subdomain of example.com, or `*` for any public host. Empty blocks everything. */
  readonly allowedHosts: readonly string[];
  readonly timeoutMs: number;
  readonly maxBodyBytes: number;
  readonly maxHeaders: number;
  readonly maxHeaderValueBytes: number;
  readonly maxRedirects: number;
};

export const DEFAULT_EGRESS_LIMITS = {
  timeoutMs: 5_000,
  maxBodyBytes: 64 * 1024,
  maxHeaders: 20,
  maxHeaderValueBytes: 1024,
  maxRedirects: 3,
} as const;

/** WEBHOOK_EGRESS_ALLOWED_HOSTS: comma-separated hosts (or `*.domain`). Unset means no webhook may be sent. */
export function egressPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): EgressPolicy {
  const allowedHosts = (env.WEBHOOK_EGRESS_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);
  return { allowedHosts, ...DEFAULT_EGRESS_LIMITS };
}

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata (169.254.169.254)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48],
  ['100::', 64], // discard
  ['2001::', 23], // IETF protocol assignments (incl. Teredo)
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (deprecated)
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** True for any address a webhook must not reach: loopback, private, link-local, metadata, multicast, reserved. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, 'ipv4');
  if (family === 6) {
    // IPv4-mapped (::ffff:a.b.c.d or ::ffff:xxxx:xxxx): never a legitimate webhook target.
    if (/^::ffff:/i.test(address) || /^0{0,4}:0{0,4}:0{0,4}:0{0,4}:0{0,4}:ffff:/i.test(address)) return true;
    return blocked.check(address, 'ipv6');
  }
  return true; // not an IP at all
}

function hostAllowed(host: string, allowedHosts: readonly string[]): boolean {
  // '*' (B6.2b tenant webhooks): any public host; the other checks (no IPs or local names, public addresses only) still apply.
  return allowedHosts.some((entry) =>
    entry === '*' || (entry.startsWith('*.') ? host.endsWith(entry.slice(1)) && host.length > entry.length - 1 : host === entry),
  );
}

/**
 * Check a destination host against the policy, before any network access: a name, not an address,
 * never a local one, and on the allowlist. For a destination that is not an HTTPS URL (a mail
 * server, #195); `what` names it in the refusal. Returns the host as it is compared.
 */
export function assertAllowedHost(rawHost: string, policy: EgressPolicy, what = 'Webhook'): string {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(host)) throw new EgressBlockedError(`${what} URL must name a host, not an IP address`);
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new EgressBlockedError(`${what} host ${host} is not allowed`);
  }
  if (!hostAllowed(host, policy.allowedHosts)) {
    throw new EgressBlockedError(`${what} host ${host} is not on the egress allowlist`);
  }
  return host;
}

/** Parse and check a destination URL against the policy, before any network access. */
export function assertAllowedUrl(raw: string, policy: EgressPolicy): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new EgressBlockedError('Webhook URL is not a valid URL');
  }
  if (url.protocol !== 'https:') throw new EgressBlockedError('Webhook URL must use https');
  if (url.username || url.password) throw new EgressBlockedError('Webhook URL must not contain credentials');
  if (url.port && url.port !== '443') throw new EgressBlockedError('Webhook URL must use the default https port');
  assertAllowedHost(url.hostname, policy);
  return url;
}

export type Resolver = (hostname: string) => Promise<LookupAddress[]>;
const systemResolver: Resolver = (hostname) => dns.lookup(hostname, { all: true, verbatim: true });

/**
 * Resolve a host and refuse it if any of its addresses is not public (no mixing a private address into round-robin).
 * `what` names the destination in the refusal, as in assertAllowedHost. When the look-up itself fails, its error is the
 * `cause` of the refusal.
 */
export async function resolvePublic(hostname: string, resolve: Resolver = systemResolver, what = 'Webhook'): Promise<LookupAddress[]> {
  let addresses: LookupAddress[];
  try {
    addresses = await resolve(hostname);
  } catch (err) {
    throw new EgressBlockedError(`${what} host ${hostname} did not resolve: ${(err as Error).message}`, { cause: err });
  }
  if (addresses.length === 0) throw new EgressBlockedError(`${what} host ${hostname} did not resolve`);
  const bad = addresses.find((a) => isBlockedAddress(a.address));
  if (bad) throw new EgressBlockedError(`${what} host ${hostname} resolves to a non-public address`);
  return addresses;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A `lookup` for the socket itself: the address the connection uses is the one
 * that was checked, so a second, rebinding DNS answer cannot reach a private host.
 */
export function pinnedLookup(resolve: Resolver = systemResolver) {
  return (hostname: string, options: { all?: boolean } | number | undefined, callback: LookupCallback) => {
    resolvePublic(hostname, resolve).then(
      (addresses) => {
        if (typeof options === 'object' && options?.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
      (err: Error) => callback(Object.assign(err, { code: 'EGRESS_BLOCKED' }) as NodeJS.ErrnoException, ''),
    );
  };
}

const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'expect',
]);
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

/** Validate workflow-supplied headers: no hop-by-hop or routing headers, bounded count and size, no CR/LF. */
export function sanitizeHeaders(headers: Record<string, string>, policy: EgressPolicy): Record<string, string> {
  const entries = Object.entries(headers);
  if (entries.length > policy.maxHeaders) throw new EgressBlockedError(`At most ${policy.maxHeaders} webhook headers are allowed`);
  const out: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (!HEADER_NAME.test(name)) throw new EgressBlockedError(`Webhook header name "${name.slice(0, 64)}" is invalid`);
    if (FORBIDDEN_HEADERS.has(name.toLowerCase())) throw new EgressBlockedError(`Webhook header ${name} may not be set`);
    if (/[\r\n\0]/.test(value) || Buffer.byteLength(value) > policy.maxHeaderValueBytes) {
      throw new EgressBlockedError(`Webhook header ${name} has an invalid or oversized value`);
    }
    out[name] = value;
  }
  return out;
}

export type SafePostDeps = { resolve?: Resolver; fetch?: typeof undiciFetch };

/**
 * Send one request to an allowlisted HTTPS endpoint. Redirects are followed
 * only for 307/308 (which keep the method and body), at most maxRedirects
 * times, each target re-checked. Returns the final status; the response body
 * is never read.
 */
export async function safeRequest(
  method: 'GET' | 'POST',
  rawUrl: string,
  payload: unknown,
  headers: Record<string, string>,
  policy: EgressPolicy,
  deps: SafePostDeps = {},
): Promise<{ status: number; url: string }> {
  const body = method === 'POST' ? JSON.stringify(payload) : undefined;
  if (body !== undefined && Buffer.byteLength(body) > policy.maxBodyBytes) throw new EgressBlockedError(`Webhook payload exceeds ${policy.maxBodyBytes} bytes`);
  const safeHeaders = sanitizeHeaders(headers, policy);
  const resolve = deps.resolve ?? systemResolver;
  const doFetch = deps.fetch ?? undiciFetch;
  const dispatcher = new Agent({ connect: { lookup: pinnedLookup(resolve) as never, timeout: policy.timeoutMs } });
  const signal = AbortSignal.timeout(policy.timeoutMs);
  try {
    let url = assertAllowedUrl(rawUrl, policy);
    for (let hop = 0; ; hop += 1) {
      await resolvePublic(url.hostname, resolve);
      const res = await doFetch(url, {
        method,
        redirect: 'manual',
        signal,
        dispatcher,
        headers: body !== undefined ? { ...safeHeaders, 'content-type': 'application/json' } : safeHeaders,
        ...(body !== undefined ? { body } : {}),
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || (res.status !== 307 && res.status !== 308)) {
          throw new EgressBlockedError(`Webhook redirect (HTTP ${res.status}) not followed`);
        }
        if (hop >= policy.maxRedirects) throw new EgressBlockedError('Webhook redirected too many times');
        url = assertAllowedUrl(new URL(location, url).toString(), policy);
        continue;
      }
      return { status: res.status, url: url.toString() };
    }
  } finally {
    await dispatcher.close().catch(() => undefined);
  }
}

/** Most of a response body safePostForm reads; a token endpoint's answer is small. */
export const MAX_FORM_RESPONSE_BYTES = 64 * 1024;

/**
 * POST a form-encoded body to an allowlisted HTTPS endpoint and read its
 * response body, for an OAuth token endpoint. Unlike safeRequest it follows no
 * redirect, since the request carries client credentials that must not be sent
 * on to another host, and it reads at most maxResponseBytes of the answer.
 */
export async function safePostForm(
  rawUrl: string,
  form: Readonly<Record<string, string>>,
  headers: Record<string, string>,
  policy: EgressPolicy,
  deps: SafePostDeps = {},
  maxResponseBytes: number = MAX_FORM_RESPONSE_BYTES,
): Promise<{ status: number; body: string }> {
  const { status, body } = await exchange('POST', rawUrl, { body: new URLSearchParams(form).toString(), contentType: 'application/x-www-form-urlencoded' }, headers, policy, deps, maxResponseBytes);
  return { status, body };
}

/** Most of a response body safePostJsonForResponse reads: a page of records from an API. */
export const MAX_JSON_RESPONSE_BYTES = 2 * 1024 * 1024;

/**
 * POST a JSON body to an allowlisted HTTPS endpoint and read the answer, for an
 * API whose response the connector needs (Shopify's GraphQL Admin API). Like
 * safePostForm it follows no redirect, since the request carries an access
 * token, and it reads at most maxResponseBytes. The response headers come back
 * too, for what the API reports in them (the version it answered with).
 */
export function safePostJsonForResponse(
  rawUrl: string,
  payload: unknown,
  headers: Record<string, string>,
  policy: EgressPolicy,
  deps: SafePostDeps = {},
  maxResponseBytes: number = MAX_JSON_RESPONSE_BYTES,
): Promise<{ status: number; body: string; headers: Headers }> {
  return exchange('POST', rawUrl, { body: JSON.stringify(payload), contentType: 'application/json' }, headers, policy, deps, maxResponseBytes);
}

/**
 * GET, or POST a JSON body, to an allowlisted HTTPS endpoint and read the
 * answer, for a REST API the connector reads and writes (WooCommerce's). Like
 * safePostJsonForResponse it follows no redirect, since the request carries
 * credentials, and it reads at most maxResponseBytes; the response headers
 * come back for what the API reports in them (totals for paging).
 */
export function safeJsonRequest(
  method: 'GET' | 'POST',
  rawUrl: string,
  payload: unknown,
  headers: Record<string, string>,
  policy: EgressPolicy,
  deps: SafePostDeps = {},
  maxResponseBytes: number = MAX_JSON_RESPONSE_BYTES,
): Promise<{ status: number; body: string; headers: Headers }> {
  const sent = method === 'POST' ? { body: JSON.stringify(payload ?? {}), contentType: 'application/json' } : undefined;
  return exchange(method, rawUrl, sent, headers, policy, deps, maxResponseBytes);
}

/** One request that reads its answer: no redirect followed, the body bounded. */
async function exchange(
  method: 'GET' | 'POST',
  rawUrl: string,
  sent: { body: string; contentType: string } | undefined,
  headers: Record<string, string>,
  policy: EgressPolicy,
  deps: SafePostDeps,
  maxResponseBytes: number,
): Promise<{ status: number; body: string; headers: Headers }> {
  if (sent && Buffer.byteLength(sent.body) > policy.maxBodyBytes) throw new EgressBlockedError(`Request body exceeds ${policy.maxBodyBytes} bytes`);
  const safeHeaders = sanitizeHeaders(headers, policy);
  const resolve = deps.resolve ?? systemResolver;
  const doFetch = deps.fetch ?? undiciFetch;
  const dispatcher = new Agent({ connect: { lookup: pinnedLookup(resolve) as never, timeout: policy.timeoutMs } });
  const signal = AbortSignal.timeout(policy.timeoutMs);
  try {
    const url = assertAllowedUrl(rawUrl, policy);
    await resolvePublic(url.hostname, resolve);
    const res = await doFetch(url, {
      method,
      redirect: 'manual',
      signal,
      dispatcher,
      headers: sent ? { ...safeHeaders, 'content-type': sent.contentType, accept: 'application/json' } : { ...safeHeaders, accept: 'application/json' },
      ...(sent ? { body: sent.body } : {}),
    });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined);
      throw new EgressBlockedError(`Redirect (HTTP ${res.status}) not followed: it would resend the credentials`);
    }
    return { status: res.status, body: await readBounded(res.body, maxResponseBytes), headers: new Headers(res.headers as unknown as HeadersInit) };
  } finally {
    await dispatcher.close().catch(() => undefined);
  }
}

/** Reads a response body as text, refusing one longer than `max` bytes. */
async function readBounded(stream: AsyncIterable<Uint8Array> | null | undefined, max: number): Promise<string> {
  if (!stream) return '';
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > max) throw new EgressBlockedError(`Response exceeds ${max} bytes`);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** POST a JSON body to an allowlisted HTTPS endpoint (see safeRequest). */
export function safePostJson(
  rawUrl: string,
  payload: unknown,
  headers: Record<string, string>,
  policy: EgressPolicy,
  deps: SafePostDeps = {},
): Promise<{ status: number; url: string }> {
  return safeRequest('POST', rawUrl, payload, headers, policy, deps);
}
