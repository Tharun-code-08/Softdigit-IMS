import { createHmac, randomBytes } from 'crypto';
import { DEFAULT_EGRESS_LIMITS, type EgressPolicy } from '../../../common/net/safe-egress';

/** Signing secrets start with this, so they are recognisable (and found by secret scanners). */
export const WEBHOOK_SECRET_PREFIX = 'whsec_';

export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(32).toString('base64url')}`;
}

/** The secret's start shown in lists, to tell secrets apart (never enough to use it). */
export function secretHint(secret: string): string {
  return secret.slice(0, WEBHOOK_SECRET_PREFIX.length + 6);
}

/**
 * The signature header value for a body sent at `timestamp` (seconds): `v1=` + hex HMAC-SHA256 of `<timestamp>.<body>`
 * with the endpoint's secret. A receiver recomputes it over the raw body and compares in constant time, and rejects old
 * timestamps (replays).
 */
export function signWebhook(secret: string, timestamp: number, body: string): string {
  return `v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

/** The JSON body of a delivery, the same bytes on every attempt (what is signed). */
export function webhookBody(payload: unknown): string {
  return JSON.stringify(payload);
}

/**
 * Where tenant webhooks may go: any public HTTPS host on port 443 (TENANT_WEBHOOK_ALLOWED_HOSTS narrows it to listed
 * hosts or *.domains). The egress client still refuses IP literals, local names, private or reserved addresses (each
 * connection pinned to a checked address), other ports and redirects off the allowlist.
 */
export function tenantWebhookPolicy(env: NodeJS.ProcessEnv = process.env): EgressPolicy {
  const listed = (env.TENANT_WEBHOOK_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);
  return { ...DEFAULT_EGRESS_LIMITS, allowedHosts: listed.length ? listed : ['*'], timeoutMs: 10_000, maxBodyBytes: 256 * 1024 };
}
