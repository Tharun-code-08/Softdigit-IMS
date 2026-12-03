import type { ConfigService } from '@nestjs/config';

/**
 * Cookie names and the Secure flag for the session cookies (ASVS V3.3.1).
 *
 * Over HTTPS the cookies get a name prefix that the browser itself enforces:
 * - `__Host-` (CSRF cookie, path `/`): only accepted with Secure, Path=/ and no Domain, so a sibling subdomain or a
 *   plain-HTTP response cannot set or overwrite it (no "cookie tossing" against the double-submit check).
 * - `__Secure-` (refresh, trusted-device and Google sign-in cookies, which use a narrower path or a shared Domain):
 *   only accepted with Secure, so a plain-HTTP response cannot set them.
 *
 * Plain names stay in use over plain HTTP (local development), where a browser refuses prefixed cookies.
 *
 * Reading accepts the prefixed name first and the old plain name only when the prefixed one is absent, so people
 * signed in before this change keep their session: their next refresh writes the prefixed cookie and clears the
 * old one. The fallback can be removed once every session has refreshed (sessions refresh at least every 15
 * minutes while in use).
 */

export const CSRF_COOKIE_BASE = 'csrf_token';
export const TRUSTED_MFA_COOKIE_BASE = 'remember_me';
export const DEFAULT_REFRESH_COOKIE_BASE = 'session_id';
/** Google sign-in/sign-up flow cookies (path /api/v1/auth/onboarding, minutes long). */
export const GOOGLE_ONBOARDING_COOKIE_BASE = 'google_onboarding';
export const GOOGLE_ONE_TAP_COOKIE_BASE = 'google_one_tap';
/** Set for the domain the landing page and the app share, so `__Secure-`, never `__Host-`. */
export const GOOGLE_HANDOFF_COOKIE_BASE = 'google_handoff';

type Config = Pick<ConfigService, 'get'>;

function isHttpsUrl(value: string | undefined): boolean {
  return typeof value === 'string' && /^https:\/\//i.test(value.trim());
}

/**
 * Secure whenever the site is served over HTTPS: in production, when cookies are SameSite=None (which browsers
 * require to be Secure), or when the app's public URL is https (staging and other non-production hosts).
 */
export function authCookieSecure(config: Config, sameSite?: string): boolean {
  if (sameSite === 'none') return true;
  if (config.get<string>('NODE_ENV') === 'production') return true;
  const origins = [config.get<string>('APP_BASE_URL'), config.get<string>('PUBLIC_WEB_URL'), ...String(config.get<string>('WEB_ORIGIN') ?? '').split(',')];
  return origins.some((origin) => isHttpsUrl(origin));
}

function prefixed(prefix: '__Host-' | '__Secure-', base: string, secure: boolean): string {
  if (!secure || base.startsWith('__')) return base;
  return `${prefix}${base}`;
}

export function hostCookieName(base: string, secure: boolean): string {
  return prefixed('__Host-', base, secure);
}

export function secureCookieName(base: string, secure: boolean): string {
  return prefixed('__Secure-', base, secure);
}

/** Every name a cookie may arrive under, preferred first. */
export function hostCookieNames(base: string): string[] {
  return base.startsWith('__') ? [base] : [`__Host-${base}`, base];
}

export function secureCookieNames(base: string): string[] {
  return base.startsWith('__') ? [base] : [`__Secure-${base}`, base];
}

type CookieJars = { cookies?: Record<string, unknown>; signedCookies?: Record<string, unknown> };

/**
 * The value of the first of `names` that is present (signed jar before plain). Once a preferred name is present the
 * later ones are not consulted, even if its value is unusable: a tampered `__Host-` cookie must not fall back to a
 * plain-named one that a sibling host could have planted.
 */
export function readFirstCookie(req: CookieJars, names: readonly string[]): string | undefined {
  for (const name of names) {
    const jars = [req.signedCookies, req.cookies].filter((jar): jar is Record<string, unknown> => jar !== undefined && jar[name] !== undefined);
    if (jars.length === 0) continue;
    // cookie-parser puts `false` in signedCookies for a cookie whose signature does not match.
    const value = jars.map((jar) => jar[name]).find((v): v is string => typeof v === 'string' && v !== '');
    return value;
  }
  return undefined;
}

export function hasAnyCookie(req: CookieJars, names: readonly string[]): boolean {
  return names.some((name) => [req.cookies, req.signedCookies].some((jar) => jar !== undefined && jar[name] !== undefined));
}

export function refreshCookieBase(config: Config): string {
  return config.get<string>('REFRESH_COOKIE_NAME', DEFAULT_REFRESH_COOKIE_BASE) ?? DEFAULT_REFRESH_COOKIE_BASE;
}
