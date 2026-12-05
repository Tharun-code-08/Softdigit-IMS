/**
 * Where the links in our emails go: invitations, password resets, quote portals, security
 * alerts, plan and receipt mails, unsubscribe pages, the return from Google Drive. One rule
 * for all of them, so the one setting (PUBLIC_WEB_URL) decides where every link lands.
 *
 * This file imports nothing from Nest on purpose: the startup check (env.validation.ts) and
 * the deploy check run it on a bare environment.
 */

type EnvLookup = (name: string) => string | undefined;

/** Development only: production refuses to start without a real address (webLinkProblem). */
export const DEV_WEB_ORIGIN = 'http://localhost:5173';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]']);

function withoutTrailingSlash(value: string | undefined): string | null {
  const trimmed = value?.trim().replace(/\/+$/, '');
  return trimmed ? trimmed : null;
}

/**
 * PUBLIC_WEB_URL; else the older names WEB_APP_URL and APP_URL (plan and receipt mails used to
 * read only those); else the first entry of WEB_ORIGIN. null when none of them is set.
 */
export function configuredWebOrigin(get: EnvLookup): string | null {
  return (
    withoutTrailingSlash(get('PUBLIC_WEB_URL')) ??
    withoutTrailingSlash(get('WEB_APP_URL')) ??
    withoutTrailingSlash(get('APP_URL')) ??
    withoutTrailingSlash(get('WEB_ORIGIN')?.split(',')[0])
  );
}

/**
 * Production refuses to start when emails would send people somewhere they cannot use or
 * should not trust: no address at all, this machine, or plain http (an invitation or
 * password-reset link carries a one-time credential). It cannot tell that a valid https
 * address is the wrong site (an old staging domain once was): scripts/diagnostics/
 * predeploy-env-check.js prints the address so that is seen before each deploy.
 */
export function webLinkProblem(env: Record<string, unknown>): string | null {
  if (env.NODE_ENV !== 'production') return null;
  const fix =
    'Set PUBLIC_WEB_URL to the https address people open the web app at (for example https://app.example.com): every link in an email goes there.';
  const origin = configuredWebOrigin((name) => (typeof env[name] === 'string' ? (env[name] as string) : undefined));
  if (!origin) return `No web address is set for the links in emails. ${fix}`;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return `The web address for email links (${origin}) is not a valid address. ${fix}`;
  }
  if (LOOPBACK_HOSTS.has(url.hostname)) return `Links in emails would point at ${url.hostname}, which only works on the server itself. ${fix}`;
  if (url.protocol !== 'https:') return `Links in emails would use plain http (${origin}); invitation and password-reset links must be https. ${fix}`;
  return null;
}
