import { durationMs } from './app-session';

/**
 * Browser and desktop sessions last until the person logs out: every refresh moves the end
 * date to JWT_REFRESH_EXPIRES from now (default 400 days), so anyone who opens the app at
 * least once in that window stays signed in. Logging out, a password change, an admin
 * revoking the session, refresh-token reuse and an idle limit a company sets still end it.
 */
export const DEFAULT_REFRESH_EXPIRES = '400d';

const DAY_MS = 24 * 3600_000;

/** Browsers cap cookie lifetimes at 400 days; a longer Max-Age is silently cut to that. */
export const MAX_COOKIE_AGE_MS = 400 * DAY_MS;

/** How long a browser/desktop session lives after its last refresh. */
export function webSessionTtlMs(raw: string | undefined | null): number {
  return durationMs(raw, durationMs(DEFAULT_REFRESH_EXPIRES, MAX_COOKIE_AGE_MS));
}

/** Max-Age for the refresh and CSRF cookies: the session lifetime, at most what browsers keep. */
export function sessionCookieMaxAgeMs(raw: string | undefined | null): number {
  return Math.min(webSessionTtlMs(raw), MAX_COOKIE_AGE_MS);
}
