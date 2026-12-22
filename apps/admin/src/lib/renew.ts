import type { AxiosInstance, AxiosRequestConfig } from 'axios';
import { useSession, type AdminUser } from './session';

/**
 * Renewing the sign-in when the short-lived access token runs out. The server's refresh cookie is replaced on every
 * use, and using an old one again ends all of the person's sessions, so: one renewal at a time across every tab, no
 * second try after an unanswered one, and none for a tab nobody has touched for a while.
 */

/** No click, key, scroll or touch in any Control Center tab for this long: the sign-in is not renewed. */
export const IDLE_LIMIT_MS = 30 * 60_000;
const ACTIVE_KEY = 'softdigit-admin-active';
const OFF_KEY = 'softdigit-admin-renew-off';
const LOCK = 'softdigit-admin-refresh';

/** Sent with the renewal and sign-out calls: the server's check that the request comes from this app. */
export const CSRF_HEADER = 'X-CSRF-Token';
export const csrfToken = () => /(?:^|;\s*)csrf_token=([^;]*)/.exec(document.cookie)?.[1] ?? null;

/** A request that must not be renewed and sent again. */
export type RenewableConfig = AxiosRequestConfig & { renewed?: boolean };

let lastInput = Date.now();
let lastShared = 0;

export function idleMs(now = Date.now()): number {
  return Math.max(0, now - Math.max(lastInput, Number(localStorage.getItem(ACTIVE_KEY)) || 0));
}

function markActive(now = Date.now()) {
  lastInput = now;
  if (now - lastShared < 5_000) return;
  lastShared = now;
  localStorage.setItem(ACTIVE_KEY, String(now));
}

if (typeof window !== 'undefined') {
  const onInput = () => {
    // Back after being away too long: the first click must not count as having been here all along.
    if (idleMs() > IDLE_LIMIT_MS) useSession.getState().expire();
    markActive();
  };
  for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(event, onInput, { capture: true, passive: true });
  // A new sign-in starts the clock again and allows renewal after an unanswered one.
  useSession.subscribe((state, previous) => {
    if (!state.accessToken || previous.accessToken) return;
    localStorage.removeItem(OFF_KEY);
    lastShared = 0;
    markActive();
  });
}

type Renewed = { accessToken?: string; user?: AdminUser & { onboardingStage?: string } };

/** One renewal. The caller holds the lock. Returns the new token, or null when this tab has to sign in again. */
async function rotate(api: AxiosInstance): Promise<string | null> {
  const before = useSession.getState();
  if (!before.accessToken || !before.user || localStorage.getItem(OFF_KEY) || !csrfToken()) return null;
  try {
    const res = await api.post('/auth/refresh', { idleMs: idleMs() }, { timeout: 15_000 });
    const { accessToken, user } = ((res.data as { data?: Renewed }).data ?? res.data) as Renewed;
    // Signed out, or in again, while this was on its way.
    const current = useSession.getState();
    if (current.accessToken !== before.accessToken) return current.accessToken;
    // The cookie belongs to the browser, not this tab: never carry on as a different person.
    if (!accessToken || !user || user.id !== before.user.id || !user.isPlatformAdmin || user.onboardingStage === 'SECURITY') return null;
    before.setSession(accessToken, user);
    return accessToken;
  } catch (error) {
    // No answer: the server may already have replaced the cookie, so no tab may send the old one again.
    if (!(error as { response?: unknown }).response) localStorage.setItem(OFF_KEY, '1');
    return null;
  }
}

let inFlight: Promise<string | null> | null = null;

/** A token to retry a refused request with, or null. `refused` is the token that request carried. */
export async function renewSession(api: AxiosInstance, refused: string): Promise<string | null> {
  const { accessToken } = useSession.getState();
  if (!accessToken) return null;
  if (accessToken !== refused) return accessToken;
  // Without a lock two tabs could use the same cookie, so do not renew at all.
  if (!navigator.locks || idleMs() > IDLE_LIMIT_MS) return null;
  inFlight ??= Promise.resolve(navigator.locks.request(LOCK, () => rotate(api))).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Ends the server session. Waits for any renewal, so one cannot hand out a new cookie after this. */
export async function endServerSession(api: AxiosInstance): Promise<void> {
  const send = () => api.post('/auth/logout', undefined, { renewed: true } as RenewableConfig);
  if (!navigator.locks) {
    await send();
    return;
  }
  await navigator.locks.request(LOCK, async () => {
    try {
      await send();
    } catch (error) {
      // An expired token cannot sign out: renew once, however long the tab sat, then sign out.
      if ((error as { response?: { status?: number } }).response?.status !== 401 || !(await rotate(api))) throw error;
      await send();
    }
  });
}
