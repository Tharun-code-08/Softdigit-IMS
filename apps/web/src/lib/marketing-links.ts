/**
 * The production apex (softdigitconsulting.com) is a MARKETING-ONLY domain in
 * AppRoutes — it renders just the landing page and redirects every other path
 * (incl. /login, /signup) back to "/". The actual auth/app pages live on the
 * app subdomain. So on that apex we must point auth links at the app origin;
 * on every other host (staging, app subdomain, localhost) the routes exist
 * same-origin, so relative links work as-is.
 */
const APP_ORIGIN = import.meta.env.VITE_APP_URL?.trim() || 'https://app.softdigitconsulting.com';

/** Hosts that serve the marketing-only landing page (must hop to the app origin). */
const MARKETING_ONLY_HOSTS = ['softdigitconsulting.com', 'www.softdigitconsulting.com'];

/** True on the marketing-only apex, where only the landing and legal pages exist. */
export function isMarketingOnlyHost(hostname: string | undefined = typeof window === 'undefined' ? undefined : window.location.hostname): boolean {
  return Boolean(hostname && MARKETING_ONLY_HOSTS.includes(hostname));
}

/** The app's own origin (sign-in, dashboard), without a trailing slash. */
export function appOrigin(): string {
  return APP_ORIGIN.replace(/\/$/, '');
}

/** App routes that do NOT exist on the marketing-only apex. */
const APP_AUTH_PATHS = ['/login', '/signup', '/forgot-password', '/reset-password'];

function isAppAuthPath(href: string): boolean {
  return APP_AUTH_PATHS.some((p) => href === p || href.startsWith(`${p}?`) || href.startsWith(`${p}/`));
}

/**
 * Rewrite an app-auth path to the app origin when we're on the marketing-only
 * apex; otherwise return it unchanged. Non-auth and already-absolute hrefs pass
 * through untouched.
 */
export function resolveAuthHref(href: string): string {
  if (typeof window === 'undefined') return href;
  if (!href.startsWith('/') || href.startsWith('//')) return href;
  if (!isAppAuthPath(href)) return href;
  if (isMarketingOnlyHost()) {
    return `${appOrigin()}${href}`;
  }
  return href;
}

const MARKETING_ORIGIN = import.meta.env.VITE_MARKETING_URL?.trim() || 'https://softdigitconsulting.com';

/**
 * Where "home" is from the sign-in pages. A production app build redirects "/" to /login (AppRoutes),
 * so a same-origin "/" link there leads straight back to the sign-in page: point at the marketing
 * site instead. Development builds render the landing page at "/", so "/" works there.
 */
export function marketingHomeHref(isDev: boolean = import.meta.env.DEV): string {
  return isDev ? '/' : MARKETING_ORIGIN;
}
