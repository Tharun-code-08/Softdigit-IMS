/** Where the login page goes when there's no usable return path. */
export const DEFAULT_AFTER_LOGIN = '/overview';

/**
 * The return path after sign-in comes from the URL the visitor arrived on
 * (RequirePlatformAdmin passes location.pathname), so it is attacker-chosen.
 * Accept only a same-app absolute path: one leading "/", then not "/" or "\"
 * (protocol-relative "//evil" and "/\evil", which browsers and older routers
 * treat as another host), no backslashes or control characters anywhere, and
 * nothing that parses to another origin.
 */
export function safeRedirectPath(from: unknown, fallback = DEFAULT_AFTER_LOGIN): string {
  if (typeof from !== 'string' || from.length === 0 || from.length > 2048) return fallback;
  if (!from.startsWith('/') || from.startsWith('//')) return fallback;
  // Backslashes and control characters (tab, newline, ...) are how "/\evil" and
  // "/\t/evil" variants slip past a prefix check.
  // eslint-disable-next-line no-control-regex -- matching control characters is the point here
  if (from.includes('\\') || /[\u0000-\u001f\u007f]/.test(from)) return fallback;
  try {
    const base = 'https://admin.invalid';
    if (new URL(from, base).origin !== base) return fallback;
  } catch {
    return fallback;
  }
  return from;
}

/** Sections of this admin a server-sent link may open. */
const ADMIN_PREFIXES = ['/operations', '/tenants', '/support', '/feature-flags', '/communications', '/ai', '/revenue', '/overview', '/users', '/audit', '/security', '/incidents', '/maintenance'];

/**
 * A link carried by a notification or an alert, if it opens a page of this admin. Older notifications point at the
 * web app's /platform pages, which do not exist here, so they get no link.
 */
export function adminLink(url: string | null | undefined): string | null {
  if (!url) return null;
  const safe = safeRedirectPath(url, '');
  return safe && ADMIN_PREFIXES.some((p) => safe === p || safe.startsWith(`${p}/`) || safe.startsWith(`${p}?`)) ? safe : null;
}
