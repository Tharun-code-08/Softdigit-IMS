import { deleteBrowserCookie, readBrowserCookie, writeBrowserCookie } from './browser-cookies';

/**
 * "This browser is signed in to the app": a hint the landing page can read.
 *
 * The landing page (softdigitconsulting.com) and the app (app.softdigitconsulting.com) are
 * different origins, so the landing page cannot see the app's stored session or its
 * host-only cookies. The app writes this cookie for the parent domain whenever it has a
 * session and removes it when the session ends. It holds no token or identity: a stale
 * hint only means the "Go to Dashboard" link leads to the sign-in page.
 */
export const SIGNED_IN_HINT_COOKIE = 'sd_signed_in';

const PARENT_DOMAIN = 'softdigitconsulting.com';
const MAX_AGE_SECONDS = 400 * 24 * 3600;

/** The parent domain on production hosts; host-only elsewhere (localhost, previews). */
export function hintCookieDomain(hostname: string): string | undefined {
  return hostname === PARENT_DOMAIN || hostname.endsWith(`.${PARENT_DOMAIN}`) ? PARENT_DOMAIN : undefined;
}

export function hasSignedInHint(): boolean {
  return readBrowserCookie(SIGNED_IN_HINT_COOKIE) === '1';
}

export function setSignedInHint(signedIn: boolean, hostname: string = window.location.hostname): void {
  const domain = hintCookieDomain(hostname);
  if (signedIn) {
    if (hasSignedInHint()) return;
    writeBrowserCookie(SIGNED_IN_HINT_COOKIE, '1', { domain, maxAgeSeconds: MAX_AGE_SECONDS, sameSite: 'Lax' });
  } else if (hasSignedInHint()) {
    deleteBrowserCookie(SIGNED_IN_HINT_COOKIE, '/', domain);
  }
}

type SessionSnapshot = { accessToken: string | null; user: unknown };
type SessionStore = { getState(): SessionSnapshot; subscribe(listener: (state: SessionSnapshot) => void): () => void };

/**
 * Keeps the hint in step with the app's session. Call it on app hosts only: the landing
 * host never has a session of its own and must not clear the app's hint.
 */
export function watchSignedInHint(store: SessionStore): () => void {
  const sync = (state: SessionSnapshot) => setSignedInHint(Boolean(state.accessToken && state.user));
  sync(store.getState());
  return store.subscribe(sync);
}
