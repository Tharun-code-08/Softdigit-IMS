import { applyAccessToken, extractMobileAuthPayload, api, refreshSessionOnce } from '@/api/client';
import { clearSession, loadSession, saveSession } from '@/lib/secure-storage';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { clearLocalSession } from '@/lib/session-cleanup';
import { useAccessStore } from '@/store/accessStore';
import { cleanUpLegacySignIn } from '@/lib/auth/legacy-cleanup';
import { initAppLock } from '@/lib/auth/app-lock';
import { useLockStore } from '@/store/lockStore';
import { clearQueryCache } from '@/lib/query-client';
import { warehouseQueue } from '@/lib/warehouse-queue';
import { unregisterCurrentDevice } from '@/lib/device-info';
import { extractMfaChallenge, type MfaChallenge, type MfaFactor } from '@/lib/mfa';

export type { MfaChallenge } from '@/lib/mfa';

let bootstrapPromise: Promise<void> | null = null;

/**
 * Restores the stored session at app start. Safe to call more than once: a
 * remount of the root layout joins the run already in progress instead of
 * starting a second refresh with the same (single-use) refresh token.
 */
export function bootstrapSession(): Promise<void> {
  if (!bootstrapPromise) {
    bootstrapPromise = runBootstrap().finally(() => {
      bootstrapPromise = null;
    });
  }
  return bootstrapPromise;
}

async function runBootstrap(): Promise<void> {
  // Once per install: the saved password of the old biometric sign-in and "remember me".
  await cleanUpLegacySignIn();
  // Before the first refresh: it tells the server whether this phone can lock (X-App-Lock).
  await initAppLock();
  const { accessToken, refreshToken, userJson } = await loadSession();
  if (!accessToken || !refreshToken || !userJson) {
    // Nobody signed in: nothing to lock.
    useLockStore.getState().unlock();
    useAuthStore.getState().setInitialized(true);
    return;
  }
  let user: AuthUser;
  try {
    user = JSON.parse(userJson) as AuthUser;
  } catch {
    await clearSession();
    useAuthStore.getState().setInitialized(true);
    return;
  }
  useAuthStore.getState().setSession(accessToken, refreshToken, user);
  applyAccessToken(accessToken);
  try {
    // Stores and persists the rotated tokens itself.
    await refreshSessionOnce();
  } catch (err) {
    // Offline or a server error keeps the stored session; only a rejected
    // refresh token signs the user out.
    const status = (err as { response?: { status?: number } }).response?.status;
    if (status === 401 || status === 403) {
      applyAccessToken(null);
      await clearLocalSession();
    }
  }
  useAuthStore.getState().setInitialized(true);
}

export type LoginResult = { status: 'signed-in' } | { status: 'mfa-required'; challenge: MfaChallenge };

async function storeSignedInSession(payload: unknown): Promise<void> {
  const auth = extractMobileAuthPayload(payload);
  if (!auth) throw new Error('Unexpected login response');
  useAuthStore.getState().setSession(auth.accessToken, auth.refreshToken, auth.user);
  useAccessStore.getState().setSignedOutReason(null);
  // The person just proved who they are: the app opens unlocked.
  useLockStore.getState().unlock();
  applyAccessToken(auth.accessToken);
  await saveSession(auth.accessToken, auth.refreshToken, JSON.stringify(auth.user));
  // Device + push registration runs from useNotificationSetup once the
  // authenticated app shell mounts (it needs a push token).
}

/** Email + password sign-in. The server opens the workspace used last (switch in Settings). */
export async function loginWithCredentials(email: string, password: string): Promise<LoginResult> {
  const res = await api.post('/auth/mobile/login', { email, password });
  const challenge = extractMfaChallenge(res.data);
  if (challenge) return { status: 'mfa-required', challenge };
  await storeSignedInSession(res.data);
  return { status: 'signed-in' };
}

/**
 * Finish a two-step sign-in with a 6-digit authenticator code or a backup code.
 * The native route returns the refresh token in the body (no cookies).
 */
export async function completeMfaLogin(
  challengeToken: string,
  factor: MfaFactor,
): Promise<void> {
  const res = await api.post('/auth/mobile/mfa/login/verify', { challengeToken, ...factor });
  await storeSignedInSession(res.data);
}

/**
 * Moves this session to another workspace the person belongs to. Refused while the phone
 * still holds documents it has not sent: they belong to the current workspace. Cached
 * data of the old workspace is dropped; the caller sends the user back to the start.
 */
export async function switchWorkspace(companyId: string): Promise<void> {
  const { user, refreshToken } = useAuthStore.getState();
  if (!user || !refreshToken) throw new Error('Sign in again to switch workspaces.');
  const unsent = (await warehouseQueue.list()).filter((row) => row.owner.startsWith(`${user.id}:`) && row.state !== 'done');
  if (unsent.length > 0) {
    throw new Error(`This phone has ${unsent.length} document${unsent.length === 1 ? '' : 's'} not sent yet. Send or review them in Sync status before switching.`);
  }
  const res = await api.post('/auth/mobile/workspaces/switch', { companyId, refreshToken });
  await clearQueryCache();
  await storeSignedInSession(res.data);
}

export async function logoutSession(): Promise<void> {
  const { refreshToken, accessToken } = useAuthStore.getState();
  // Remove this handset's push registration first, while still authenticated,
  // so the next user on this phone does not get this account's notifications.
  if (accessToken) await unregisterCurrentDevice();
  try {
    if (accessToken && refreshToken) {
      await api.post('/auth/mobile/logout', { refreshToken });
    }
  } catch {
    // ignore revoke errors
  }
  applyAccessToken(null);
  // Cached company data and notifications belong to the user signing out.
  await clearLocalSession();
}
